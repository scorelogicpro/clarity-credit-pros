/**
 * Fixture runner — Master Prompt Part VIII, VIII.3, VIII.4.
 *
 * Loads fixture manifests, validates their structure, and runs the
 * redaction gate (VIII.2a) on any fixture text.
 *
 * SCORING (Tier 1, VIII.3): `scoreManifest` compares a build's actual
 * output to a reviewer-written manifest and reports found, missed, and
 * extra (plus status and flag mismatches). It is pure arithmetic over
 * the `FixtureManifest` shape — it scores whatever it is given and
 * knows nothing about where the manifest came from. That is why the
 * RUNNER stays honest about test 33: `runFixture` scores only a REAL
 * fixture (`kind: "REAL_REDACTED"`, `real: true`) supplied with actual
 * build output. A synthetic placeholder is never scored — scoring it
 * would be circular (the placeholder was written to match the code,
 * not the other way round) — and a real fixture without actual output
 * is NOT_RUN. Test 33 therefore stays NOT_RUN until real redacted
 * fixtures with reviewer-written manifests arrive; the scorer itself
 * is tested on synthetic manifest SHAPES (asserting its arithmetic),
 * never as a test-33 pass.
 *
 * Fixtures never appear in a consumer account or a production count.
 */

import { redactionGate } from "./redaction";

export interface FixtureManifest {
  id: string;
  kind: "SYNTHETIC_PLACEHOLDER" | "REAL_REDACTED";
  /** Synthetic placeholders are NOT real reports. Never present them as such. */
  real: boolean;
  description: string;
  proves: string;
  expectedFindings: string[];
  expectedNoFindings: string[];
  expectedStatuses: string[];
  expectedFlags: string[];
  fixtureText: string;
}

export interface FixtureRunResult {
  fixtureId: string;
  manifestValid: boolean;
  redactionGatePassed: boolean;
  redactionViolations: string[];
  /** "NOT_RUN …" until a real fixture with report data is scored (test 33); "SCORED …" once scored. */
  audit: string;
  /** Present only when the fixture was scored (real fixture + actual output). */
  score?: ManifestScore;
  note: string;
}

/** The build's actual output for one fixture, in manifest terms. */
export interface ActualFixtureOutput {
  /** Finding keys produced by the build (same vocabulary as the manifest: account, field, tag, class, remedy — joined as the manifest writes them). */
  findings: string[];
  statuses: string[];
  flags: string[];
}

export interface ManifestScore {
  found: string[];
  missed: string[];
  /** Actual findings the manifest does not expect (extra findings on a clean fixture are failures, VIII.3). */
  extra: string[];
  /** Expected-no-finding items the build found anyway (a subset of `extra`, called out separately). */
  unexpectedNoFindings: string[];
  statusMismatches: string[];
  flagMismatches: string[];
  passed: boolean;
}

function setDifference(a: string[], b: string[]): string[] {
  const inB = new Set(b);
  return a.filter((v) => !inB.has(v));
}

function symmetricDifference(a: string[], b: string[]): string[] {
  return [...setDifference(a, b), ...setDifference(b, a)];
}

/**
 * Score actual build output against a reviewer-written manifest
 * (VIII.3). Pure comparison — no fixture data is read here. `passed`
 * requires zero missed, zero extra, and no status or flag mismatch.
 */
export function scoreManifest(manifest: FixtureManifest, actual: ActualFixtureOutput): ManifestScore {
  const found = manifest.expectedFindings.filter((f) => actual.findings.includes(f));
  const missed = setDifference(manifest.expectedFindings, actual.findings);
  const extra = setDifference(actual.findings, manifest.expectedFindings);
  const unexpectedNoFindings = manifest.expectedNoFindings.filter((f) =>
    actual.findings.includes(f),
  );
  const statusMismatches = symmetricDifference(manifest.expectedStatuses, actual.statuses);
  const flagMismatches = symmetricDifference(manifest.expectedFlags, actual.flags);
  return {
    found,
    missed,
    extra,
    unexpectedNoFindings,
    statusMismatches,
    flagMismatches,
    passed:
      missed.length === 0 &&
      extra.length === 0 &&
      statusMismatches.length === 0 &&
      flagMismatches.length === 0,
  };
}

export function validateManifest(m: FixtureManifest): string[] {
  const errors: string[] = [];
  if (!/^FX-\d{2}$/.test(m.id)) errors.push(`Bad fixture id: ${m.id}`);
  if (!m.description) errors.push("Missing description");
  if (!m.proves) errors.push("Missing proves field");
  if (m.real && m.kind !== "REAL_REDACTED") errors.push("Real fixture must be kind REAL_REDACTED");
  if (!m.real && m.kind !== "SYNTHETIC_PLACEHOLDER") errors.push("Non-real fixture must be SYNTHETIC_PLACEHOLDER");
  return errors;
}

export function runFixture(
  manifest: FixtureManifest,
  reviewerConfirmed: boolean,
  actual?: ActualFixtureOutput,
): FixtureRunResult {
  const manifestValid = validateManifest(manifest).length === 0;
  const gate = redactionGate(manifest.fixtureText, reviewerConfirmed);
  if (manifest.real && actual) {
    const score = scoreManifest(manifest, actual);
    return {
      fixtureId: manifest.id,
      manifestValid,
      redactionGatePassed: gate.passed,
      redactionViolations: gate.violations,
      audit: `SCORED — found ${score.found.length}, missed ${score.missed.length}, extra ${score.extra.length} (test 33)`,
      score,
      note: score.passed
        ? "Real redacted fixture scored against its reviewer-written manifest."
        : "Real redacted fixture scored against its reviewer-written manifest; mismatches outstanding.",
    };
  }
  return {
    fixtureId: manifest.id,
    manifestValid,
    redactionGatePassed: gate.passed,
    redactionViolations: gate.violations,
    audit: manifest.real
      ? "NOT_RUN — real fixture supplied without report data; scoring (test 33) needs the redacted report and its reviewer-written expected-results manifest"
      : "NOT_RUN — synthetic placeholder: no reviewer-written expected-results manifest; scoring it would be circular (test 33 needs real redacted fixtures)",
    note: manifest.real
      ? "Real redacted fixture."
      : "SYNTHETIC PLACEHOLDER — not a real report. Real redacted fixture still needed from michael before Session 7, test 33.",
  };
}

export function runAllFixtures(
  manifests: FixtureManifest[],
  reviewerConfirmed: boolean,
  actualById?: Record<string, ActualFixtureOutput>,
): FixtureRunResult[] {
  return manifests.map((m) => runFixture(m, reviewerConfirmed, actualById?.[m.id]));
}
