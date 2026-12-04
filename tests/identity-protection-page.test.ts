/**
 * Identity Protection page — static assertions (page-audit Blockers 2
 * and 4, Confusing 3, 2026-11-19). The page is a client component
 * with no test renderer in this repo, so the wiring is asserted on
 * its source the way tests/ui-buttons.test.ts asserts page buttons:
 * no hardcoded person anywhere, the profile comes from the
 * onboarding session, no session means no mode, the mode is
 * restored on mount, and every § 1681c-2 element needs its evidence
 * recorded before it counts.
 */

import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const PAGE = fs.readFileSync(path.resolve(__dirname, "../app/identity-protection/page.tsx"), "utf-8");

describe("the Identity Protection page runs on the real consumer, never a hardcoded person", () => {
  it("has no hardcoded profile and no synthetic consumer id", () => {
    expect(PAGE).not.toContain("synthetic-consumer-1");
    expect(PAGE).not.toContain("Alex Morgan");
    expect(PAGE).not.toContain("SYNTHETIC_PROFILE");
    expect(PAGE).not.toContain("100 Example Way");
    expect(PAGE).not.toContain("alex.morgan@example.test");
    expect(PAGE).not.toContain("555-010-1234");
  });

  it("loads the profile from the onboarding session in the URL", () => {
    expect(PAGE).toContain("?session=");
    expect(PAGE).toContain("/api/onboarding/session?id=");
    expect(PAGE).toContain("flags.identity_theft");
    expect(PAGE).toContain("mailingFirstName");
  });

  it("shows the consumer's name from the session", () => {
    expect(PAGE).toContain("For:");
    expect(PAGE).toContain("mailingLastName");
  });

  it("shows a no-profile state and disables Open with no session", () => {
    expect(PAGE).toContain("Open this from your onboarding session — no profile is loaded here");
    expect(PAGE).toContain("no-session");
    // The Open button is disabled unless a session with the flag is loaded.
    expect(PAGE).toMatch(/disabled=\{!canOpen\}/);
    expect(PAGE).toContain("canOpen");
  });

  it("does not open a mode when identity theft has not been flagged on the session", () => {
    expect(PAGE).toMatch(/Identity theft hasn/);
    expect(PAGE).toMatch(/been flagged on this onboarding session/);
    expect(PAGE).toMatch(/flagSet/);
  });
});

describe("the page restores the mode and never resets it by re-opening", () => {
  it("GETs the existing mode on mount", () => {
    expect(PAGE).toContain("/api/freeze/mode?consumerId=");
  });

  it("disables the Open button while the request is in flight", () => {
    expect(PAGE).toContain("opening");
    expect(PAGE).toContain("Opening…");
    expect(PAGE).toMatch(/disabled=\{!canOpen\}/);
  });
});

describe("the page requires evidence per § 1681c-2 element", () => {
  it("labels each checkbox as a confirmation and warns a bare tick is a false record", () => {
    expect(PAGE).toContain("I confirm I have:");
    expect(PAGE).toMatch(/Ticking a box\s+without the document is a false record/);
  });

  it("has an evidence reference input per element, sent with the tick", () => {
    expect(PAGE).toContain("Evidence reference");
    expect(PAGE).toContain("evidence:");
    expect(PAGE).toContain("elementEvidence");
  });

  it("disables a checkbox until its evidence is recorded", () => {
    expect(PAGE).toContain("Record the evidence reference first");
    expect(PAGE).toMatch(/needsEvidence/);
  });
});
