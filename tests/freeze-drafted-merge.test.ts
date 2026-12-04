/**
 * B8 page fix — re-running "Make freeze letters" keeps earlier
 * drafted letters.
 *
 * Wave 1 proved the server side never wipes on a re-run
 * (tests/freeze-b4-b5-b8.test.ts); the wipe was client-side only:
 * `makeLetters` in app/freeze/page.tsx did `setDrafted(made)` /
 * `setFailed(notMade)`, replacing the lists, so retrying one failed
 * agency dropped every earlier drafted letter — and with them the
 * §3/§4 eligibility derived from `drafted`. The page now merges
 * instead of replacing.
 *
 * These tests pin the page source, the way the repo pins other
 * page code (cf. the audit-p0-wave3 print-letter test): a Next.js
 * page file may only export its default component, so the merge
 * helpers cannot be imported — exporting them was tried and
 * reverted, because the generated route types reject any extra
 * named export from a page. The assertions below pin the merge
 * semantics, not just its name: the drafted dedupe key
 * (agency+template) and the failed-list rule (a retried agency's
 * old failure goes away whether the retry succeeded or failed
 * again).
 *
 * No consumer PII here: only agency ids.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

const page = readFileSync("app/freeze/page.tsx", "utf8");

describe("B8 page fix — makeLetters merges instead of replacing", () => {
  it("never replaces the drafted/failed lists wholesale", () => {
    expect(page).not.toContain("setDrafted(made);");
    expect(page).not.toContain("setFailed(notMade);");
  });

  it("merges the run's results into the existing lists", () => {
    expect(page).toContain("setDrafted((prev) => mergeDraftedLetters(prev, made));");
    expect(page).toContain("setFailed((prev) => mergeFailedLetters(prev, made, notMade));");
  });
});

describe("B8 page fix — mergeDraftedLetters keeps earlier drafts", () => {
  it("is defined, deduped by agency+template: a re-made letter replaces its own entry, everything else is kept", () => {
    expect(page).toContain("function mergeDraftedLetters(prev: DraftedLetter[], made: DraftedLetter[])");
    // The dedupe key: a previous draft survives unless the new run
    // made the same agency+template — so a re-run for a second
    // agency keeps the first letter, a re-made letter replaces its
    // own entry, and reply/lift letters for other templates survive.
    expect(page).toContain("m.agencyId === d.agencyId && m.template === d.template");
  });

  it("returns the kept drafts first, then the new ones", () => {
    const fn = page.slice(page.indexOf("function mergeDraftedLetters"));
    expect(fn).toContain("...prev.filter((d) => !made.some");
    expect(fn).toContain("...made,");
  });
});

describe("B8 page fix — mergeFailedLetters keeps failures for agencies not retried", () => {
  it("is defined, and drops a retried agency's old failure whether the retry succeeded or failed again", () => {
    expect(page).toContain("function mergeFailedLetters(");
    const fn = page.slice(page.indexOf("function mergeFailedLetters"));
    expect(fn).toContain("!made.some((m) => m.agencyId === f.agencyId)");
    expect(fn).toContain("!notMade.some((n) => n.agencyId === f.agencyId)");
    expect(fn).toContain("...notMade,");
  });
});
