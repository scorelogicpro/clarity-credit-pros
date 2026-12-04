import { describe, it, expect, beforeEach } from "vitest";
import {
  absoluteUrl,
  renderEmail,
  renderEmailBody,
  renderEmailLayout,
  EMAIL_TOKENS,
} from "@/lib/email/template";

const ADDRESS = "100 Example Ave, Testville TX 00000";

describe("branded email template", () => {
  beforeEach(() => {
    process.env.PUBLIC_APP_URL = "https://claritycreditpros.com";
  });

  it("wraps any body in the full branded document with site tokens", () => {
    const html = renderEmailLayout("<p>Hello.</p>", { subject: "Hi", postalAddress: ADDRESS });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('data-ce-email-layout="v1"');
    expect(html).toContain(EMAIL_TOKENS.ground);
    expect(html).toContain(EMAIL_TOKENS.pinkNeon);
    expect(html).toContain("https://claritycreditpros.com/email/hero.jpg");
    expect(html).toContain("Clarity Credit Pros — Score Logic Pro LLC");
    expect(html).toContain(ADDRESS);
    expect(html).not.toMatch(/<script/i);
  });

  it("is idempotent and makes relative links absolute", () => {
    const once = renderEmailLayout('<p><a href="/documents">x</a></p>', { subject: "s", postalAddress: ADDRESS });
    expect(once).toContain('href="https://claritycreditpros.com/documents"');
    expect(once).not.toMatch(/href="\/(?!\/)/);
    expect(renderEmailLayout(once, { subject: "s", postalAddress: ADDRESS })).toBe(once);
  });

  it("unsubscribe line only on non-essential mail", () => {
    const regular = renderEmailLayout("<p>x</p>", { subject: "s", postalAddress: ADDRESS });
    const essential = renderEmailLayout("<p>x</p>", { subject: "s", postalAddress: ADDRESS, showUnsubscribe: false });
    expect(regular).toMatch(/unsubscribe in/);
    expect(essential).not.toMatch(/unsubscribe in/);
    expect(essential).toMatch(/account or legal notice/);
  });

  it("escapes content and moves the preheader into the hidden preview", () => {
    const body = renderEmailBody({
      preheader: "Preview <here>",
      eyebrow: "Case update",
      heading: "A <b>heading</b>",
      blocks: [{ type: "paragraph", text: "<img src=x onerror=1>" }],
    });
    expect(body).not.toContain("<img src=x");
    expect(body).toContain("&lt;b&gt;heading&lt;/b&gt;");
    const html = renderEmailLayout(body, { subject: "s", postalAddress: ADDRESS });
    expect(html).toContain("Preview &lt;here&gt;");
    expect(html).not.toContain("ce-preheader:");
  });

  it("renders every component with a matching plain-text part", () => {
    const { htmlBody, textBody } = renderEmail({
      heading: "Your letters were mailed",
      blocks: [
        { type: "paragraph", text: "Three letters went out." },
        { type: "button", label: "Track them", href: "/tracking", secondary: { label: "Letters", href: "/documents" } },
        { type: "callout", tone: "warning", text: "Responses due in 30 days." },
        { type: "details", rows: [["Bureau", "Experian"]] },
        { type: "steps", items: [{ title: "Mailed", text: "Certified" }, { title: "Delivered" }] },
        { type: "list", items: [{ text: "Item", href: "/command-center" }] },
        { type: "stat", label: "Open items", value: "3" },
        { type: "divider" },
        { type: "note", text: "Small print." },
      ],
    });
    expect(htmlBody).toContain("https://claritycreditpros.com/tracking");
    expect(htmlBody).toContain(EMAIL_TOKENS.pink);
    expect(textBody).toContain("Track them: https://claritycreditpros.com/tracking");
    expect(textBody).toContain("[Action needed] Responses due in 30 days.");
    expect(textBody).toContain("- Bureau: Experian");
    expect(textBody).toContain("1. Mailed — Certified");
  });

  it("drops unsafe link schemes", () => {
    expect(absoluteUrl("javascript:alert(1)")).toBe("https://claritycreditpros.com");
    expect(absoluteUrl("mailto:info@claritycreditpros.com")).toBe("mailto:info@claritycreditpros.com");
  });
});
