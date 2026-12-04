import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { createSession, getSession } from "@/lib/onboarding/store";
import { POST } from "@/app/api/onboarding/contact/route";

function post(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/onboarding/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("identity-theft screening question", () => {
  it("'yes' qualifies the consumer: flag set and returned", async () => {
    const s = createSession("consumer_idt_yes");
    const res = await post({ sessionId: s.id, identityTheft: "yes" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { flags: { identity_theft: boolean }; contact: { identityTheft: string } };
    expect(body.flags.identity_theft).toBe(true);
    expect(body.contact.identityTheft).toBe("yes");
    expect(getSession(s.id)!.flags.identity_theft).toBe(true);
  });

  it("'no' and 'unsure' leave Identity Protection locked", async () => {
    for (const answer of ["no", "unsure"]) {
      const s = createSession(`consumer_idt_${answer}`);
      s.flags.identity_theft = true; // e.g. guessed by the chat
      const res = await post({ sessionId: s.id, identityTheft: answer });
      expect(res.status).toBe(200);
      expect(getSession(s.id)!.flags.identity_theft).toBe(false);
    }
  });

  it("rejects any other value", async () => {
    const s = createSession("consumer_idt_bad");
    const res = await post({ sessionId: s.id, identityTheft: "maybe" });
    expect(res.status).toBe(400);
  });

  it("the onboarding letters step asks it and requires an answer", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "app/onboarding/page.tsx"), "utf-8");
    expect(page).toContain("Has anyone used your name or Social Security number without your permission?");
    expect(page).toMatch(/disabled=\{loading \|\| !sessionMinted \|\| !identityTheft/);
  });

  it("the nav shows Identity Protection only to qualified consumers", () => {
    const nav = fs.readFileSync(path.join(process.cwd(), "app/components/ConsumerNav.tsx"), "utf-8");
    expect(nav).toContain("identityQualified");
    expect(nav).toContain("flags?.identity_theft === true");
  });

  it("the Identity Protection page carries the full recovery plan with citations", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "app/identity-protection/page.tsx"), "utf-8");
    for (const cite of ["§ 1681c-1(a)", "§ 1681c-1(i)", "§ 1681c-2(a)", "§ 1681g(e)", "§ 1681s-2(a)(6)"]) {
      expect(page).toContain(cite);
    }
    expect(page).toContain("IdentityTheft.gov");
  });
});
