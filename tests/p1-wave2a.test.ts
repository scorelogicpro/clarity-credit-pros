/**
 * P1 Wave 2a — F-7 client waterfalls, parallelised.
 *
 * The wizard resume, /documents, and /game-plan pages fetched
 * session then extraction-status then (conditionally) ran, fully
 * sequential. The session + extraction-status fetches now run in
 * parallel (Promise.all shape: one in-flight extraction fetch
 * started before the session fetch resolves), and each page makes
 * exactly one extraction-status fetch on its load path — the
 * game-plan staleness check and no-run branch share the one
 * in-flight fetch instead of fetching in two branches.
 *
 * Client components are asserted on source here, the repo's
 * established pattern for page behaviour (see
 * tests/ui-buttons.test.ts and tests/ops-pages-audit-fixes.test.ts).
 * The extraction polling itself is unchanged (P1-4 owns polling
 * fixes in Wave 2b): the remaining `extraction?sessionId` fetch
 * on each page is the poller's, not a second load-path fetch.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

function src(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf-8");
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("F-7 — wizard resume fetches session + extraction-status in parallel", () => {
  const s = () => src("app/onboarding/page.tsx");

  it("starts the extraction fetch before awaiting the session response", () => {
    // The resume effect starts the extraction fetch (keyed by the
    // resume id, which is known up front) and only then awaits the
    // session fetch — the two overlap instead of running in series.
    expect(s()).toContain("const exPromise = fetchExtraction(resumeId);");
    const effect = s().slice(s().indexOf("const exPromise = fetchExtraction(resumeId);"));
    expect(effect).toContain("await fetch(`/api/onboarding/session?id=");
    expect(s()).toContain("await exPromise");
  });

  it("the resume effect makes exactly one extraction-status fetch (the other is the poller)", () => {
    expect(count(s(), "extraction?sessionId")).toBe(2);
    // The second fetch is pollExtraction (the 3s poller, unchanged —
    // P1-4 owns polling in Wave 2b), not a second resume fetch.
    expect(s()).toContain("const res = await fetch(`/api/onboarding/extraction?sessionId=${encodeURIComponent(id)}`);");
  });
});

describe("F-7 — documents fetches session + extraction-status in parallel", () => {
  const s = () => src("app/documents/page.tsx");

  it("one in-flight extraction fetch, started before the session fetch", () => {
    expect(count(s(), "extraction?sessionId")).toBe(1);
    expect(s()).toContain("const exPromise = fetchExtraction();");
    expect(s()).toContain("const ex = await exPromise;");
  });

  it("the demo-audit loader is untouched (Wave 2b owns its decoupling)", () => {
    expect(s()).toContain("loadAuditAndConfirmations");
  });
});

describe("F-7 — game-plan shares one extraction fetch between its branches", () => {
  const s = () => src("app/game-plan/page.tsx");

  it("one in-flight extraction fetch serves the staleness check and the no-run branch", () => {
    // Two occurrences: the shared in-flight fetch and the
    // checkExtraction poller (unchanged — P1-4 owns polling).
    expect(count(s(), "extraction?sessionId")).toBe(2);
    expect(s()).toContain("const exPromise = (async () => {");
    expect(s()).toContain("const ex = await exPromise;");
    expect(s()).toContain("const ex = (await exPromise) ?? {};");
  });
});
