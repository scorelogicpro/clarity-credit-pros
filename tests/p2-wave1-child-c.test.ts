/**
 * P2 Wave 1, Child C — audit-page logo swap (F-9, P2-4) + small
 * copy/UX fixes (P2-5): A-M1, A-M5, A-M6, B-m-1, B-m-7, C-m1, C-m3,
 * C-m4, C-m5, C-m6, E-12, E-08, E-09, and the G-§1.4 token alignment.
 *
 * E-06 is deliberately NOT covered here: selectAll's created_at
 * default lives in lib/integrations/supabase-client.ts, which another
 * child owns — the default and its consequence are recorded in the
 * wave report, not changed in code.
 *
 * Synthetic data only (Jordan Lee / Springfield IL; FX-01 fixture).
 * No real key, no live call.
 */

import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import type { AuditRun, Finding } from "@/lib/audit/types";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore } from "@/lib/documents/store";
import { buildConfirmationCards, answerCard } from "@/lib/documents/confirmation";
import { draftDocuments } from "@/lib/documents/drafting";
import { mailingInstructions } from "@/lib/documents/mailing";
import { findUnmaskedAccountNumbers } from "@/lib/documents/quality";
import {
  SYNTHETIC_CONSUMER,
  FX_11_TIMELY_NOTICE_DATE,
  FX_11_TODAY,
} from "@/lib/documents/fixtures";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf-8");
const ENCLOSURES = { photoId: true, proofOfAddress: true };

function fx01Run(): AuditRun {
  clearAudits();
  clearDocumentsStore();
  return runAudit({ consumerId: "test-p2-c", reports: FX_01 });
}

/** A synthetic knowledge-dependent finding, as in tests/session3.test.ts. */
function knowledgeFinding(overrides: Partial<Finding> & { id: string }): Finding {
  return {
    itemPermanentId: "AC-TEST0001",
    accountPermanentId: "AC-TEST0001",
    bureau: "Experian",
    section: "6.2",
    tag: "M2-STRUCT-LOGIC",
    fieldName: "status",
    reportedValue: "Late",
    detail: "Status says late, but the payment history is all OK.",
    exhibit: "Experian — AC-TEST0001 — 6.2 — Exhibit #1 — p.1",
    class: "Potential inaccuracy requiring verification",
    severity: "Moderate",
    confidence: "Low",
    confidenceReason: "The lead depends on consumer knowledge.",
    remedy: "Investigate/verify",
    correctedValue: null,
    authorityIds: ["fcra-1681i", "fcra-1681e-b"],
    recipient: "CRA",
    needsConfirmation: true,
    faceOfReport: false,
    sourceLabel: "REPORT-SHOWN",
    confirmationState: "UNCONFIRMED",
    ...overrides,
  };
}

describe("F-9 — audit page serves the optimized WebP, not the 499KB PNG", () => {
  it("never serves the 499KB PNG — the page is branded by the site nav and hero", () => {
    const audit = read("app/audit/page.tsx");
    expect(audit).not.toContain('src="/brand-logo.png"');
  });
});

describe("G-§1.4 — SVG art uses the token hexes; zinc is gone; legal pages are glass", () => {
  it("illustrations + infographics + wizard inline art use #FF3CAC / #1E1E28, never the drifted hexes", () => {
    for (const rel of [
      "lib/onboarding/illustrations.tsx",
      "lib/marketing/infographics.tsx",
      "app/onboarding/page.tsx",
    ]) {
      const src = read(rel);
      expect(src.toLowerCase()).not.toContain("#ff2d78");
      expect(src.toLowerCase()).not.toContain("#1f2432");
    }
    expect(read("lib/onboarding/illustrations.tsx")).toContain('#FF3CAC');
    expect(read("lib/onboarding/illustrations.tsx")).toContain('#1E1E28');
    expect(read("lib/marketing/infographics.tsx")).toContain('#FF3CAC');
    expect(read("lib/marketing/infographics.tsx")).toContain('#1E1E28');
    // The text-consent checkbox uses the neon token class, not a hex.
    expect(read("app/onboarding/page.tsx")).toContain("accent-neon");
    expect(read("app/onboarding/page.tsx")).not.toContain("accent-[#ff2d78]");
  });

  it("messages + staff pages use text-chrome, never text-zinc", () => {
    for (const rel of ["app/messages/page.tsx", "app/staff/page.tsx"]) {
      const src = read(rel);
      expect(src).not.toMatch(/text-zinc-\d+/);
      expect(src).toContain("text-chrome");
    }
  });

  it("the legal/FAQ pages wrap their copy in a shared glass panel", () => {
    for (const rel of [
      "app/terms/page.tsx",
      "app/privacy/page.tsx",
      "app/cancellation/page.tsx",
      "app/faq/page.tsx",
    ]) {
      expect(read(rel)).toContain('className="glass-panel p-6 sm:p-8"');
    }
  });
});

describe("A-M1 — extraction-failure help link goes to /how-it-works", () => {
  it("the 'Get help getting your reports' link no longer points at /", () => {
    const page = read("app/onboarding/page.tsx");
    const idx = page.indexOf("Get help getting your reports");
    expect(idx).toBeGreaterThan(0);
    const link = page.slice(Math.max(0, idx - 400), idx);
    expect(link).toContain('href="/how-it-works"');
    expect(link).not.toContain('href="/"');
  });
});

describe("A-M5 — command-center game-plan link passes the session", () => {
  it("builds /game-plan?session= from the page's sessionId", () => {
    const page = read("app/command-center/page.tsx");
    expect(page).toContain("`/game-plan?session=${encodeURIComponent(sessionId)}`");
    expect(page).not.toContain('href="/game-plan"');
  });
});

describe("A-M6 — /cancellation is linked from the onboarding trial phase", () => {
  it("the trial phase links the Cancellation Policy where the right is described", () => {
    const page = read("app/onboarding/page.tsx");
    const trial = page.slice(page.indexOf('phase === "trial"'));
    expect(trial).toContain('href="/cancellation"');
    expect(trial).toContain("Read the full Cancellation Policy");
  });
});

describe("B-m-1 — completed progress dots jump to that step", () => {
  it("a completed dot loads that step render-only instead of going back one step", () => {
    const page = read("app/onboarding/page.tsx");
    expect(page).toContain('onClick={() => void loadStep(sessionId ?? "", s, true)}');
    // The dots block no longer calls goBack(); Back keeps its own button.
    const dots = page.slice(page.indexOf("Progress dots (II.2)"), page.indexOf("First Look card (VI.1)"));
    expect(dots).not.toContain("goBack()");
  });
});

describe("B-m-7 — crisis render keeps no Skip button", () => {
  it("Skip is hidden on the crisis render and Back stays the way out", () => {
    const page = read("app/onboarding/page.tsx");
    expect(page).toContain('rendered?.headline === "Help is here, and you matter"');
    expect(page).toContain("!isCrisisRender");
    expect(page).toContain("Skip this step");
  });
});

describe("C-m1 — non-account findings show '—', never 'Unknown creditor'", () => {
  it("the discrepancy register labels a §6.1 finding with '—' (bureau is on the row)", () => {
    const run = fx01Run();
    const nonAccount = run.findings.filter((f) => !f.accountPermanentId);
    expect(nonAccount.length).toBeGreaterThan(0);
    for (const f of nonAccount) {
      const row = run.deliverables.discrepancyRegister.find((r) => r.findingId === f.id)!;
      expect(row).toBeDefined();
      expect(row.creditor).toBe("—");
      expect(row.creditor).not.toBe("Unknown creditor");
      expect(row.bureau).toBe(f.bureau);
    }
    expect(read("lib/audit/deliverables.ts")).not.toContain("Unknown creditor");
  });
});

describe("C-m3 — mailing instructions name the receipt-based deadline, not '35 days'", () => {
  it("escalates on the Tracking response deadline; no uncited 35-day line survives", () => {
    const instructions = mailingInstructions();
    expect(instructions.join(" ")).not.toMatch(/35 days/);
    expect(instructions.join(" ")).toMatch(/response deadline shown in Tracking/);
    expect(instructions.join(" ")).toMatch(/30 days from the bureau's receipt/);
    expect(instructions.join(" ")).toMatch(/45 days in the two cases Tracking names/);
  });
});

describe("C-m4 — documents tracking list links the USPS tracker", () => {
  it("renders the same USPS TrackConfirm link as /tracking", () => {
    const page = read("app/documents/page.tsx");
    expect(page).toContain("https://tools.usps.com/go/TrackConfirmAction_input?qtc_tLabels1=");
    expect(page).toContain("encodeURIComponent(row.trackingNumber)");
  });
});

describe("C-m5 — Doc H never prints the literal word 'Collector' as the recipient name", () => {
  it("a collector finding with no resolvable account omits the name instead", () => {
    const run = fx01Run();
    const collectorFinding = knowledgeFinding({
      id: "F-COLL-P2C",
      bureau: "Experian",
      fieldName: "collection_balance",
      reportedValue: "$410",
      detail: "A collection account is reported by a collector.",
      recipient: "Collector",
      needsConfirmation: false,
      faceOfReport: true,
    });
    // "AC-TEST0001" is not an account in this run: no extracted
    // account, comparison table, or forensic record carries it, so
    // the old fallback would have printed the literal "Collector".
    expect(run.accounts.some((a) => a.permanentId === "AC-TEST0001")).toBe(false);
    const runC: AuditRun = { ...run, findings: [...run.findings, collectorFinding] };
    const set = buildConfirmationCards(runC, "test-p2-c");
    const card = set.cards.find((c) => c.findingId === collectorFinding.id)!;
    const answered = answerCard(set, card.id, "yes");
    const { documents } = draftDocuments({
      run: runC,
      confirmationSet: answered,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[collectorFinding.id, FX_11_TIMELY_NOTICE_DATE]]),
      collectorAddresses: new Map([[collectorFinding.id, "P.O. Box 123, Springfield, IL 62701"]]),
      todayIso: FX_11_TODAY,
    });
    const docH = documents.find((d) => d.letter === "H")!;
    expect(docH).toBeDefined();
    expect(docH.recipientName).toBe("");
    expect(docH.recipientName).not.toBe("Collector");
    // The header's recipient-name line is blank, not the word "Collector".
    expect(docH.body.split("\n").some((line) => line.trim() === "Collector")).toBe(false);
  });
});

describe("C-m6 — international phone numbers do not trip the account-number gate", () => {
  it("strips E.164 numbers (bare, spaced, and parenthesised) before scanning", () => {
    expect(findUnmaskedAccountNumbers("Phone: +442071234567")).toEqual([]);
    expect(findUnmaskedAccountNumbers("Phone: +44 20 7123 4567")).toEqual([]);
    expect(findUnmaskedAccountNumbers("Phone: +1 (555) 123-4567")).toEqual([]);
    expect(findUnmaskedAccountNumbers("Phone: +33 1 42 68 53 00")).toEqual([]);
    // US forms still strip, as before.
    expect(findUnmaskedAccountNumbers("Phone: (555) 123-4567")).toEqual([]);
    expect(findUnmaskedAccountNumbers("Phone: 555-123-4567")).toEqual([]);
  });

  it("stays fail-closed: a genuine account-number-shaped run is still caught", () => {
    expect(findUnmaskedAccountNumbers("Account 1234567890")).not.toEqual([]);
    expect(findUnmaskedAccountNumbers("Account 1234 5678 9012")).not.toEqual([]);
    // A 16-digit run after "+" is longer than any E.164 number, so
    // it is NOT stripped away — the gate still catches it.
    expect(findUnmaskedAccountNumbers("Phone: +1234567890123456")).not.toEqual([]);
  });
});

describe("E-12 — Terms names the session reality, not a sign-in", () => {
  it("says 'Keep your session link private', never 'Keep your sign-in secure'", () => {
    const terms = read("app/terms/page.tsx");
    expect(terms).toContain("Keep your session link private and tell us about any unauthorized use.");
    expect(terms).not.toContain("Keep your sign-in secure");
  });
});

describe("E-08 — migration 0006 re-runs cleanly on its two policies", () => {
  it("drops each policy if it exists before creating it", () => {
    const sql = read("supabase/migrations/0006_session5_command_center.sql");
    expect(sql).toContain('drop policy if exists "Consumers read their own notification deliveries"');
    expect(sql).toContain('drop policy if exists "Consumers read their own mail received records"');
    expect(sql).toContain('create policy "Consumers read their own notification deliveries"');
    expect(sql).toContain('create policy "Consumers read their own mail received records"');
  });
});

describe("E-09 — storage comments name the real method (POST for Supabase)", () => {
  it("the Supabase storage client says POST, never PUT, for the object upload", () => {
    const src = read("lib/integrations/supabase-storage-client.ts");
    expect(src).toContain("POST /storage/v1/object/{bucket}/{path}");
    expect(src).toContain('"POST object"');
    expect(src).not.toContain("PUT /storage/v1/object");
    expect(src).not.toContain('"PUT object"');
    expect(src).not.toContain("PUT one object");
  });

  it("the provider-agnostic file store says 'upload', not PUT (S3 PUTs, Supabase POSTs)", () => {
    const src = read("lib/integrations/file-store.ts");
    expect(src).not.toContain("failed PUT");
    expect(src).not.toContain("PUTs to the active provider");
    expect(src).not.toContain("PUT one object");
  });
});
