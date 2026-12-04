import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(full, out);
    else if (/\.(tsx|ts|jsx|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * Exit test 20 — every button performs a real action or is labelled.
 *
 * Session 0 had no buttons at all. Session 1 adds real wizard buttons:
 * every one must carry an onClick handler (a real action), or be a
 * disabled button whose label/title says what it is waiting on (a
 * later session). No button may promise an unbuilt feature as if it
 * worked.
 *
 * Session 5 built the Command Center, so the onboarding portal button
 * is now a real link to /command-center, and no button may say the
 * Command Center "arrives in Session 5" any more.
 */
describe("Exit test 20 — every button performs a real action or is labelled", () => {
  it("every <button> in app/ has an onClick handler, or is disabled and labelled as waiting", () => {
    const appDir = path.resolve(__dirname, "../app");
    const files = filesUnder(appDir);
    expect(files.length).toBeGreaterThan(0);
    const dead: string[] = [];
    for (const file of files) {
      const src = fs.readFileSync(file, "utf-8");
      // Match each <button ...> opening tag (may span lines).
      for (const m of src.matchAll(/<button[\s\S]*?>/g)) {
        const tag = m[0];
        const hasHandler = /onClick=/.test(tag);
        // A disabled button is labelled as waiting when its label /
        // title (or the copy right after it) says what it is waiting
        // on — originally "Session 6/7"; the documents page's audit
        // button waits on the consumer uploading their reports
        // ("upload your credit reports first").
        const following = src.slice(m.index, m.index + 400);
        const isDisabledLabelled =
          /disabled/.test(tag) &&
          (/Session [67]/.test(following) || /waiting|upload your credit reports first/i.test(tag + following));
        if (!hasHandler && !isDisabledLabelled) {
          dead.push(`${path.relative(appDir, file)}: ${tag.slice(0, 80)}`);
        }
      }
    }
    expect(dead).toEqual([]);
  });

  it("the portal button is a real link to the Command Center, not a Session 5 placeholder", () => {
    const appDir = path.resolve(__dirname, "../app");
    const files = filesUnder(appDir);
    let portalLinkFound = false;
    for (const file of files) {
      const src = fs.readFileSync(file, "utf-8");
      expect(src, `${path.relative(appDir, file)}: no button may say the Command Center arrives in Session 5`).not.toContain(
        "arrives in Session 5",
      );
      for (const m of src.matchAll(/<Link[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/Link>/g)) {
        const label = m[2].replace(/<[^>]+>/g, "").trim();
        if (/Go to my portal/i.test(label)) {
          portalLinkFound = true;
          expect(m[1], `${path.relative(appDir, file)}: portal link must point to /command-center`).toBe("/command-center");
        }
      }
      // A portal link may carry the onboarding session as a query
      // string in a template href — still a real link to the
      // Command Center, and the form the chain fix uses so the
      // portal resolves the session the wizard just completed.
      if (/Go to my portal/i.test(src) && /href=\{[^}]*`\/command-center\?session=/.test(src)) {
        portalLinkFound = true;
      }
    }
    expect(portalLinkFound).toBe(true);
  });

  it("every link in the app points to a real route that exists", () => {
    const appDir = path.resolve(__dirname, "../app");
    const files = filesUnder(appDir);
    const hrefs = new Set<string>();
    for (const file of files) {
      const src = fs.readFileSync(file, "utf-8");
      // Strip in-page anchors: href="/page#section" points at /page.
      for (const m of src.matchAll(/href="([^"]+)"/g)) hrefs.add(m[1].split("#")[0] || "/");
    }
    const routeExists = (href: string): boolean => {
      if (href.startsWith("mailto:")) return true;
      // MyFreeScoreNow policy pages (required on the plan step, pricing, terms, cancellation).
      if (/^https:\/\/app\.myfreescorenow\.com\/(privacy|cancel-policy|refund-policy)$/.test(href)) return true;
      if (href === "/") return fs.existsSync(path.join(appDir, "page.tsx"));
      if (href === "/status") return fs.existsSync(path.join(appDir, "status/page.tsx"));
      if (href === "/pricing") return fs.existsSync(path.join(appDir, "pricing/page.tsx"));
      if (href === "/how-it-works") return fs.existsSync(path.join(appDir, "how-it-works/page.tsx"));
      if (href === "/faq") return fs.existsSync(path.join(appDir, "faq/page.tsx"));
      if (href === "/cancellation") return fs.existsSync(path.join(appDir, "cancellation/page.tsx"));
      if (href === "/terms") return fs.existsSync(path.join(appDir, "terms/page.tsx"));
      if (href === "/privacy") return fs.existsSync(path.join(appDir, "privacy/page.tsx"));
      if (href === "/onboarding") return fs.existsSync(path.join(appDir, "onboarding/page.tsx"));
      if (href === "/audit") return fs.existsSync(path.join(appDir, "audit/page.tsx"));
      if (href === "/documents") return fs.existsSync(path.join(appDir, "documents/page.tsx"));
      if (href === "/game-plan") return fs.existsSync(path.join(appDir, "game-plan/page.tsx"));
      if (href === "/freeze") return fs.existsSync(path.join(appDir, "freeze/page.tsx"));
      if (href === "/identity-protection") return fs.existsSync(path.join(appDir, "identity-protection/page.tsx"));
      if (href === "/command-center") return fs.existsSync(path.join(appDir, "command-center/page.tsx"));
      if (href === "/staff") return fs.existsSync(path.join(appDir, "staff/page.tsx"));
      if (href === "/sign-in") return fs.existsSync(path.join(appDir, "sign-in/page.tsx"));
      if (href === "/api/health") return fs.existsSync(path.join(appDir, "api/health/route.ts"));
      if (href === "/api/staff/contacts?format=csv") return fs.existsSync(path.join(appDir, "api/staff/contacts/route.ts"));
      if (href === "/about") return fs.existsSync(path.join(appDir, "about/page.tsx"));
      if (href === "/contact") return fs.existsSync(path.join(appDir, "contact/page.tsx"));
      if (href === "/resources/credit-report-audit-checklist") return fs.existsSync(path.join(appDir, "resources/credit-report-audit-checklist/page.tsx"));
      if (href === "/resources/credit-report-audit-checklist.pdf") return fs.existsSync(path.join(appDir, "../public/resources/credit-report-audit-checklist.pdf"));
      // /learn library (published 2026-11-28): the hub and each article.
      if (href === "/learn" || /^\/learn\/[a-z0-9-]+$/.test(href)) return fs.existsSync(path.join(appDir, href.slice(1), "page.tsx"));
      // Static assets (preloaded fonts) must exist in /public.
      if (/^\/fonts\/[\w-]+\.woff2$/.test(href)) return fs.existsSync(path.join(appDir, "../public", href));
      return false;
    };
    for (const href of hrefs) {
      expect(routeExists(href), `Unexpected link href in app: ${href}`).toBe(true);
    }
    expect(hrefs.size).toBeGreaterThan(0);
  });
});
