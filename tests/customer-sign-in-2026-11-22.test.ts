/** Customer login, saved freeze letters, embeddable ID photos (2026-11-22). */
import { beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import {
  __hydrateConsumerCredentialsFromRows,
  __resetConsumerCredentialsForTests,
  hasConsumerPassword,
  setConsumerPassword,
  verifyConsumerSignIn,
} from "@/lib/account/credentials";
import { __clearStoreForTests, createSession, getSession, reissueSessionForConsumer, revokeSession, saveSession } from "@/lib/onboarding/store";
import { jpegName, needsConversion } from "@/lib/documents/embeddable-image";

const root = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf-8");

function post(url: string, body: unknown, ip = "203.0.113.9") {
  return new Request(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  __resetConsumerCredentialsForTests();
  __clearStoreForTests();
});

describe("credentials", () => {
  it("sets a password and signs in with it; email is case-insensitive", () => {
    expect(setConsumerPassword({ consumerId: "c1", email: "Jordan@Example.com", password: "correct-horse-1" })).toEqual({ ok: true });
    expect(hasConsumerPassword("c1")).toBe(true);
    expect(verifyConsumerSignIn("jordan@example.com", "correct-horse-1")).toEqual({ ok: true, consumerId: "c1" });
  });

  it("refuses short passwords, bad emails, and an email owned by someone else", () => {
    expect(setConsumerPassword({ consumerId: "c1", email: "a@b.co", password: "short" })).toEqual({ ok: false, problem: "too_short" });
    expect(setConsumerPassword({ consumerId: "c1", email: "not-an-email", password: "long-enough-1" })).toEqual({ ok: false, problem: "invalid_email" });
    setConsumerPassword({ consumerId: "c1", email: "a@b.co", password: "long-enough-1" });
    expect(setConsumerPassword({ consumerId: "c2", email: "A@B.co", password: "long-enough-2" })).toEqual({ ok: false, problem: "email_taken" });
  });

  it("the same answer for an unknown email and a wrong password", () => {
    setConsumerPassword({ consumerId: "c1", email: "a@b.co", password: "long-enough-1" });
    expect(verifyConsumerSignIn("nobody@b.co", "long-enough-1")).toEqual({ ok: false, reason: "invalid" });
    expect(verifyConsumerSignIn("a@b.co", "wrong-password")).toEqual({ ok: false, reason: "invalid" });
  });

  it("locks after 5 wrong passwords for 15 minutes, then unlocks", () => {
    setConsumerPassword({ consumerId: "c1", email: "a@b.co", password: "long-enough-1" });
    const t0 = new Date("2026-11-22T12:00:00Z");
    for (let i = 0; i < 4; i++) expect(verifyConsumerSignIn("a@b.co", "nope", t0).ok).toBe(false);
    expect(verifyConsumerSignIn("a@b.co", "nope", t0)).toMatchObject({ ok: false, reason: "locked" });
    expect(verifyConsumerSignIn("a@b.co", "long-enough-1", t0)).toMatchObject({ ok: false, reason: "locked" });
    expect(verifyConsumerSignIn("a@b.co", "long-enough-1", new Date(t0.getTime() + 16 * 60 * 1000))).toEqual({ ok: true, consumerId: "c1" });
  });

  it("survives a restart through the snapshot rows, hash only (never the password)", () => {
    setConsumerPassword({ consumerId: "c9", email: "z@b.co", password: "long-enough-9" });
    const src = read("lib/account/credentials.ts");
    expect(src).toContain('mirrorSnapshot(AGGREGATE, record.consumerId, record.consumerId, record)');
    __resetConsumerCredentialsForTests();
    __hydrateConsumerCredentialsFromRows([
      { aggregate: "consumer_credentials", app_id: "c9", snapshot: { consumerId: "c9", email: "z@b.co", passwordHash: "plain-text", updatedAt: "x" } },
    ]);
    expect(hasConsumerPassword("c9")).toBe(false); // a non-scrypt value is never trusted
  });
});

describe("sign-in issues a fresh session carrying the whole case", () => {
  it("from a live, an expired, or a signed-out session", () => {
    const s = createSession("consumer-carry");
    s.contact.email = "carry@b.co";
    s.contact.mailingFirstName = "Jordan";
    saveSession(s);
    const fresh = reissueSessionForConsumer("consumer-carry")!;
    expect(fresh.id).not.toBe(s.id);
    expect(fresh.contact.mailingFirstName).toBe("Jordan");
    expect(getSession(s.id)).toBeUndefined(); // the old id stops working
    expect(getSession(fresh.id)?.consumerId).toBe("consumer-carry");

    revokeSession(fresh.id); // signed out
    const again = reissueSessionForConsumer("consumer-carry")!;
    expect(again.contact.mailingFirstName).toBe("Jordan");

    again.expiresAt = new Date(Date.now() - 1000).toISOString(); // expired
    expect(getSession(again.id)).toBeUndefined();
    const third = reissueSessionForConsumer("consumer-carry")!;
    expect(getSession(third.id)?.contact.email).toBe("carry@b.co");
  });

  it("routes: set password → sign in → status; wrong password 401", async () => {
    const s = createSession("consumer-route");
    saveSession(s);
    const { POST: setPw } = await import("@/app/api/account/password/route");
    const { POST: signIn } = await import("@/app/api/account/sign-in/route");
    const { GET: status } = await import("@/app/api/account/status/route");
    const r1 = await setPw(post("/api/account/password", { sessionId: s.id, email: "route@b.co", password: "long-enough-r" }));
    expect(r1.status).toBe(200);
    const bad = await signIn(post("/api/account/sign-in", { email: "route@b.co", password: "wrong-wrong" }, "203.0.113.10"));
    expect(bad.status).toBe(401);
    const good = await signIn(post("/api/account/sign-in", { email: "ROUTE@b.co", password: "long-enough-r" }, "203.0.113.10"));
    expect(good.status).toBe(200);
    const body = (await good.json()) as Record<string, unknown>;
    expect(typeof body.sessionId).toBe("string");
    expect(JSON.stringify(body)).not.toContain("scrypt");
    const st = await status(new Request(`http://localhost/api/account/status?sessionId=${body.sessionId}`));
    expect(await st.json()).toMatchObject({ signedIn: true, hasPassword: true, email: "route@b.co" });
  });
});

describe("pages", () => {
  it("Create your account asks for a password and links to sign in", () => {
    const page = read("app/onboarding/page.tsx");
    expect(page).toContain('id="account-password"');
    expect(page).toContain('"/api/account/password"');
    expect(page).toContain('href="/sign-in"');
    expect(page).not.toContain("Password sign-in comes later");
  });

  it("the site nav and Consents & Settings offer sign-in / sign-out", () => {
    expect(read("lib/landing/SiteNav.tsx")).toContain('href="/sign-in"');
    expect(read("app/consents-settings/page.tsx")).toContain("<AccountCard />");
    expect(read("app/components/AccountCard.tsx")).toContain('"/api/account/sign-out"');
  });
});

describe("ID photos are converted so the PDF can embed them", () => {
  it("converts WebP/HEIC and oversized photos; passes small JPEG/PNG through", () => {
    expect(needsConversion({ type: "image/webp", name: "id.webp", size: 200_000 })).toBe(true);
    expect(needsConversion({ type: "image/heic", name: "IMG_1.HEIC", size: 200_000 })).toBe(true);
    expect(needsConversion({ type: "image/jpeg", name: "id.jpg", size: 9_000_000 })).toBe(true);
    expect(needsConversion({ type: "image/jpeg", name: "id.jpg", size: 900_000 })).toBe(false);
    expect(needsConversion({ type: "image/png", name: "bill.png", size: 900_000 })).toBe(false);
    expect(jpegName("IMG_4534.HEIC")).toBe("IMG_4534.jpg");
  });

  it("both upload paths convert before sending", () => {
    for (const p of ["app/onboarding/page.tsx", "app/documents/page.tsx"]) {
      expect(read(p), p).toContain("file = await toEmbeddableImage(file);");
    }
  });
});
