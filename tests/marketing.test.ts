import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  CANCELLATION_LINE,
  FAQ_ITEMS,
  FINDER_DISCLAIMER,
  LEGAL_DISCLAIMER,
  MONTHLY_CENTS,
  PLANS,
  TRIAL_DAYS,
  VIOLATION_TYPES,
  allMarketingCitationsVerified,
  finderChecks,
  planTotalCents,
  trialCancelledCents,
  trialEndsAt,
} from "../lib/marketing/content";

const APP = path.resolve(__dirname, "../app");
const MARKETING_PAGES = [
  "page.tsx",
  "pricing/page.tsx",
  "how-it-works/page.tsx",
  "faq/page.tsx",
  "cancellation/page.tsx",
  "terms/page.tsx",
  "privacy/page.tsx",
];

function readMarketing(rel: string): string {
  return fs.readFileSync(path.join(APP, rel), "utf-8");
}

/** Source with block and line comments removed, so tests judge rendered
 *  copy and code, not the explanatory comments (which may name a banned
 *  phrase precisely to say it is banned). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1");
}

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(full, out);
    else if (/\.(tsx|ts|jsx|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("Marketing site — routes exist", () => {
  it("every marketing route has a page file", () => {
    for (const rel of MARKETING_PAGES) {
      expect(fs.existsSync(path.join(APP, rel)), `missing marketing page: ${rel}`).toBe(true);
    }
  });

  it("every marketing page uses the shared header and footer", () => {
    // The homepage (2026-11-21 landing redesign) carries its own
    // site nav and footer; every other marketing page keeps the
    // shared MarketingHeader / MarketingFooter.
    const home = readMarketing("page.tsx");
    expect(home).toContain("<SiteNav");
    expect(home).toContain("<SiteFooter");
    for (const rel of MARKETING_PAGES.filter((r) => r !== "page.tsx")) {
      const src = readMarketing(rel);
      expect(src, `${rel}: must use MarketingHeader`).toContain("MarketingHeader");
      expect(src, `${rel}: must use MarketingFooter`).toContain("MarketingFooter");
    }
  });
});

describe("Marketing site — pricing figures are exact", () => {
  it("plans are free scan and one paid plan: MyFreeScoreNow $49.99/month, no setup fee", () => {
    expect(PLANS.map((p) => p.id)).toEqual(["free", "monthly"]);
    const monthly = PLANS.find((p) => p.id === "monthly")!;
    expect(monthly.monthlyCents).toBe(4999);
    expect(monthly.setupCents).toBe(0);
    expect(monthly.priceLine).toBe("$49.99 per month, billed by MyFreeScoreNow");
    expect(TRIAL_DAYS).toBe(3); // Stripe path only
    expect(MONTHLY_CENTS).toBe(4999);
  });

  it("plan math is deterministic: $49.99 per month; the Stripe-path trial still costs $0", () => {
    expect(planTotalCents("monthly", 1)).toBe(4999);
    expect(planTotalCents("monthly", 6)).toBe(29994);
    expect(planTotalCents("monthly", 12)).toBe(59988);
    expect(trialCancelledCents()).toBe(0);
    // The trial ends 3 days after it starts.
    expect(trialEndsAt(new Date("2026-11-19T00:00:00.000Z"))).toBe("2026-11-22T00:00:00.000Z");
  });

  it("no $99 setup fee anywhere in marketing content or pages", () => {
    for (const rel of MARKETING_PAGES) {
      const src = stripComments(readMarketing(rel));
      expect(src, `${rel}: no $99 setup`).not.toContain("$99");
    }
    expect(JSON.stringify(PLANS)).not.toContain("$99");
    expect(JSON.stringify(FAQ_ITEMS)).not.toContain("$99 one-time setup");
  });

  it("no checkout or payment collection exists on the marketing pages", () => {
    for (const rel of MARKETING_PAGES) {
      const src = stripComments(readMarketing(rel));
      // The privacy policy must name its payment processor (Stripe) as
      // a recipient of billing data; no page carries a buy-now CTA.
      const pattern = rel.startsWith("privacy") ? /buy now|checkout|charge my card/i : /buy now|checkout|stripe|charge my card/i;
      expect(src, `${rel}: no buy-now/checkout`).not.toMatch(pattern);
    }
  });
});

describe("Marketing site — cancellation goes by email, not Profile > Billing", () => {
  it("no rendered marketing page names a Profile > Billing path", () => {
    for (const rel of MARKETING_PAGES) {
      const src = stripComments(readMarketing(rel));
      expect(src, `${rel}: no Profile > Billing`).not.toMatch(/Profile\s*&gt;\s*Billing|Profile > Billing/);
    }
    expect(JSON.stringify(FAQ_ITEMS)).not.toMatch(/Profile > Billing/);
    expect(CANCELLATION_LINE).not.toContain("Profile");
  });

  it("cancellation instructions name the email route with subject Cancel my plan", () => {
    expect(CANCELLATION_LINE).toContain("info@claritycreditpros.com");
    expect(CANCELLATION_LINE).toContain("Cancel my plan");
    expect(CANCELLATION_LINE).toContain("3-business-day cancellation right");
    expect(readMarketing("pricing/page.tsx")).toContain("Cancel my plan");
    expect(readMarketing("cancellation/page.tsx")).toContain("Cancel my plan");
    const faq = FAQ_ITEMS.find((f) => f.question === "Can I cancel?")!;
    expect(faq.answer).toContain("info@claritycreditpros.com");
    expect(faq.answer).toContain("Cancel my plan");
    expect(faq.answer).toContain("3-business-day cancellation right");
  });

  it("the homepage cost calculator no longer says enrollment is unavailable", () => {
    const home = readMarketing("page.tsx");
    expect(home).not.toMatch(/currently unavailable/);
    expect(home).toContain("billed and cancelled through MyFreeScoreNow");
    expect(home).not.toContain("Cancel before day 3");
    expect(home).not.toContain("e-OSCAR");
  });
});

describe("Marketing site — cancellation is 3-day only", () => {
  it("the 3-business-day cancellation right is stated on pricing and cancellation pages", () => {
    expect(readMarketing("pricing/page.tsx")).toContain("3-business-day\n            cancellation right");
    const cancel = readMarketing("cancellation/page.tsx");
    expect(cancel).toContain("3-business-day cancellation right");
    expect(cancel).toContain("cancel within 3 business days of linking");
    // MyFreeScoreNow requires its policy links and forbids Clarity refund promises it does not control.
    expect(cancel).toContain("https://app.myfreescorenow.com/refund-policy");
    expect(cancel).not.toContain("full refund");
  });

  it("no longer-than-3-day guarantee appears anywhere in app/, lib/, or tests/", () => {
    const dirs = [APP, path.resolve(__dirname, "../lib"), __dirname];
    const bad: string[] = [];
    // Built from parts so this test file itself does not contain the banned string.
    const four = "1" + "4";
    const fourteen = "fourteen" + "-day";
    const banned = new RegExp(`${four}-day|${four} day|${fourteen}`, "i");
    for (const dir of dirs) {
      for (const file of filesUnder(dir)) {
        // The owner's verbatim audit prompt states Reg F's waiting
        // period ("generally 14 days") — law, not a guarantee.
        if (file.endsWith(path.join("forensic-v2", "prompt.ts"))) continue;
        const src = stripComments(fs.readFileSync(file, "utf-8"));
        if (banned.test(src)) bad.push(path.relative(path.resolve(__dirname, ".."), file));
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("Marketing site — legal stance on every page", () => {
  it("the disclaimer text is the live-site stance and appears on every marketing page", () => {
    expect(LEGAL_DISCLAIMER).toContain("not a law firm");
    expect(LEGAL_DISCLAIMER).toContain("does not provide legal advice");
    expect(LEGAL_DISCLAIMER).toContain("do not guarantee");
    expect(LEGAL_DISCLAIMER).toContain("Results vary");
    for (const rel of MARKETING_PAGES) {
      const src = readMarketing(rel);
      // Each page renders the disclaimer via <LegalNotice /> and the footer.
      expect(src, `${rel}: must render LegalNotice`).toContain("LegalNotice");
    }
  });

  it("no marketing page invents a postal address", () => {
    for (const rel of MARKETING_PAGES) {
      const src = readMarketing(rel);
      expect(src, `${rel}: no street address`).not.toMatch(/\d{1,5}\s+[A-Z][a-z]+\s+(Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr)\b/);
    }
  });
});

describe("Marketing site — every CTA goes to /onboarding", () => {
  it("no page links to the live claritycreditpros.com site", () => {
    const dirs = [APP, path.resolve(__dirname, "../lib/marketing")];
    const bad: string[] = [];
    for (const dir of dirs) {
      for (const file of filesUnder(dir)) {
        const src = stripComments(fs.readFileSync(file, "utf-8"));
        if (/https?:\/\/claritycreditpros\.com/.test(src)) {
          bad.push(path.relative(path.resolve(__dirname, ".."), file));
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("every CTA in the marketing components points to /onboarding", () => {
    const components = fs.readFileSync(
      path.resolve(__dirname, "../lib/marketing/components.tsx"),
      "utf-8",
    );
    const ctaHrefs = [...components.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(ctaHrefs).toContain("/onboarding");
    for (const href of ctaHrefs) {
      expect(href.startsWith("/") || href.startsWith("mailto:"), `unexpected href: ${href}`).toBe(true);
    }
  });
});

describe("Marketing site — violation library and finder are honest", () => {
  it("the library has exactly the 12 live-site violation types", () => {
    expect(VIOLATION_TYPES).toHaveLength(12);
    expect(VIOLATION_TYPES.map((v) => v.title)).toEqual([
      "Date of First Delinquency Errors",
      "Re-aging",
      "Duplicate Accounts",
      "Balance vs. Charge-Off Mismatch",
      "Wrong Account Status",
      "Mixed Files",
      "Outdated Reporting",
      "Missing Date Opened",
      "Incorrect ECOA Code",
      "No Permissible Purpose Inquiry",
      "Furnisher Failed to Mark Disputed",
      "Metro 2 Compliance Code Errors",
    ]);
  });

  it("every citation used in marketing content is a verified authority row", () => {
    expect(allMarketingCitationsVerified()).toBe(true);
  });

  it("no marketing content cites the unverified cases", () => {
    // Judge the data and rendered copy, not the header comment that names
    // the two rows precisely to say they must never be cited.
    const data = JSON.stringify({
      library: VIOLATION_TYPES,
      finder: ["collection", "charge-off", "late-payment", "inquiry", "mixed-file"].map((t) =>
        finderChecks(t as Parameters<typeof finderChecks>[0]),
      ),
    });
    expect(data).not.toContain("Richardson");
    expect(data).not.toContain("White v. TransUnion");
    const src = stripComments(
      fs.readFileSync(path.resolve(__dirname, "../lib/marketing/content.ts"), "utf-8"),
    );
    expect(src).not.toContain("Richardson");
    expect(src).not.toContain("White v. TransUnion");
  });

  it("the Violation Finder never emits a simulated finding", () => {
    const finder = stripComments(
      fs.readFileSync(
        path.resolve(__dirname, "../lib/marketing/violation-finder.tsx"),
        "utf-8",
      ),
    );
    // No report input, no result language.
    expect(finder).not.toContain('type="file"');
    expect(finder).not.toMatch(/we found|found violations|violations found|your report shows|scan results/i);
    // The disclaimer text lives in content.ts and is rendered via the constant.
    expect(FINDER_DISCLAIMER).toContain("Examples only, not results");
    expect(finder).toContain("FINDER_DISCLAIMER");
    expect(finder).toContain("/onboarding");
    // The data itself is example checks only, never a finding.
    for (const type of ["collection", "charge-off", "late-payment", "inquiry", "mixed-file"] as const) {
      const checks = finderChecks(type);
      expect(checks.length).toBeGreaterThan(0);
      for (const c of checks) {
        expect(JSON.stringify(c)).not.toMatch(/we found|your report shows/i);
      }
    }
  });
});

describe("Marketing site — FAQ is the live site's 9 questions", () => {
  it("all 9 questions are present with the live answers", () => {
    expect(FAQ_ITEMS).toHaveLength(9);
    expect(FAQ_ITEMS.map((f) => f.question)).toEqual([
      "Who is this for?",
      "How much does it cost?",
      "Do you guarantee deletion?",
      "Do you dispute for me?",
      "Is this legal?",
      "Do I need a lawyer?",
      "What bureaus do you support?",
      "Will checking hurt my score?",
      "Can I cancel?",
    ]);
    const cost = FAQ_ITEMS.find((f) => f.question === "How much does it cost?")!;
    expect(cost.answer).toContain("$49.99 per month");
    expect(cost.answer).toContain("billed by MyFreeScoreNow");
    expect(cost.answer).toContain("paid a commission by MyFreeScoreNow");
    expect(cost.answer).toMatch(/no setup fee/i);
    expect(cost.answer).not.toContain("$99 one-time setup");
  });
});

describe("Marketing header — optimized logo", () => {
  it("header and footer use the optimized header variant, not the 499KB original", () => {
    const components = fs.readFileSync(
      path.resolve(__dirname, "../lib/marketing/components.tsx"),
      "utf-8",
    );
    // The marketing header/footer now come from the home page's
    // SiteNav/SiteFooter (inline SVG mark, no logo file at all).
    expect(components).not.toContain('src="/brand-logo.png"');
  });

  it("the optimized header logo is under 100KB and is a 360x172 WebP", () => {
    const file = path.resolve(__dirname, "../public/brand-logo-header.webp");
    const buf = fs.readFileSync(file);
    // WebP (RIFF....WEBP) header; dimensions live in the VP8X chunk.
    expect(buf.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(buf.subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect(buf.length).toBeGreaterThan(0);
    expect(buf.length).toBeLessThan(100_000);
    // Dimensions: VP8L (lossless) packs 14-bit width-1/height-1 after the
    // 0x2f signature byte; VP8X (extended) stores 24-bit LE width-1/height-1.
    // Chunk data starts 8 bytes after the tag (4-byte tag + 4-byte size).
    const vp8l = buf.indexOf("VP8L");
    const vp8x = buf.indexOf("VP8X");
    let width = 0;
    let height = 0;
    if (vp8l >= 0) {
      const d = vp8l + 8;
      width = (((buf[d + 2] & 0x3f) << 8) | buf[d + 1]) + 1;
      height = (((buf[d + 4] & 0x0f) << 10) | (buf[d + 3] << 2) | ((buf[d + 2] >> 6) & 0x3)) + 1;
    } else if (vp8x >= 0) {
      const d = vp8x + 8;
      width = buf.readUIntLE(d, 3) + 1;
      height = buf.readUIntLE(d + 3, 3) + 1;
    }
    expect(width).toBe(360);
    expect(height).toBe(172);
  });

  it("the onboarding wizard uses the optimized header variant, not the 499KB original", () => {
    const wizard = fs.readFileSync(
      path.resolve(__dirname, "../app/onboarding/page.tsx"),
      "utf-8",
    );
    // The wizard's brand now comes from the site nav + page hero.
    expect(wizard).not.toContain('src="/brand-logo.png"');
  });

  it("the audit page carries no logo image of its own — the site nav brands it", () => {
    const audit = fs.readFileSync(path.resolve(__dirname, "../app/audit/page.tsx"), "utf-8");
    expect(audit).not.toContain('src="/brand-logo.png"');
    expect(audit).not.toContain('src="/brand-logo-header.webp"');
  });

});
