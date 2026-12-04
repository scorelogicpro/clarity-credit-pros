/**
 * Full legal name (2026-11-22): the middle name is collected, stored,
 * printed on letters, used by the §6.1 legal-name check, and offered
 * to the Freeze Center. Synthetic data only.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createSession, getSession, __clearStoreForTests } from "../lib/onboarding/store";
import { POST } from "@/app/api/onboarding/contact/route";
import { sessionLegalName } from "@/lib/audit/session-run";
import { profileFromSession } from "@/lib/documents/profile-from-session";
import { legalNamesAgree } from "@/tests/support/legacy-rules/checks";

function postContact(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/onboarding/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const ADDRESS = { street: "100 Test Way", city: "Testville", state: "AL", zip: "36000" };

describe("middle name — full legal name", () => {
  beforeEach(() => __clearStoreForTests());

  it("stores the middle name and uses it in the legal name and the letter profile", async () => {
    const session = createSession("consumer_test_middle");
    const res = await postContact({ sessionId: session.id, firstName: "Jordan", middleName: "Avery", lastName: "Lee", ...ADDRESS });
    expect(res.status).toBe(200);
    const stored = getSession(session.id)!;
    expect(stored.contact.mailingMiddleName).toBe("Avery");
    expect(sessionLegalName(stored)).toBe("Jordan Avery Lee");
    const profile = profileFromSession(stored as never);
    if ("profile" in profile) expect(profile.profile.legalName).toBe("Jordan Avery Lee");
  });

  it("an empty middle name stores as none; a non-string is rejected", async () => {
    const session = createSession("consumer_test_middle");
    await postContact({ sessionId: session.id, firstName: "Jordan", middleName: "  ", lastName: "Lee", ...ADDRESS });
    expect(getSession(session.id)!.contact.mailingMiddleName).toBeNull();
    const bad = await postContact({ sessionId: session.id, firstName: "Jordan", middleName: 7, lastName: "Lee", ...ADDRESS });
    expect(bad.status).toBe(400);
  });
});

describe("§6.1 legal-name comparison", () => {
  it("case, punctuation and a matching middle initial are not an incorrect name", () => {
    expect(legalNamesAgree("Jordan Avery Lee", "JORDAN AVERY LEE")).toBe(true);
    expect(legalNamesAgree("Jordan Avery Lee", "JORDAN A LEE")).toBe(true);
    expect(legalNamesAgree("Jordan Lee", "JORDAN AVERY LEE")).toBe(true);
    expect(legalNamesAgree("Jordan Avery Lee Jr.", "JORDAN AVERY LEE")).toBe(true);
  });
  it("a different first, last or middle name is incorrect", () => {
    expect(legalNamesAgree("Jordan Avery Lee", "JORDAN AVERY LEA")).toBe(false);
    expect(legalNamesAgree("Jordan Avery Lee", "JORDON AVERY LEE")).toBe(false);
    expect(legalNamesAgree("Jordan Avery Lee", "JORDAN BLAKE LEE")).toBe(false);
    expect(legalNamesAgree("Jordan Avery Lee", "JORDAN B LEE")).toBe(false);
  });
});
