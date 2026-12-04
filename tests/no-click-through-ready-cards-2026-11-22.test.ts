/**
 * Face-of-report items need no answer (2026-11-22, owner
 * instruction): the consumer is never walked through them one by one.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { buildConfirmationCards, cardIsDisputable } from "@/lib/documents/confirmation";

describe("ready cards are not clicked through", () => {
  it("face-of-report cards are pre-marked ready and disputable without any answer", () => {
    const run = runAudit({ consumerId: "t-ready", reports: FX_01 });
    const set = buildConfirmationCards(run, "t-ready");
    const ready = set.cards.filter((c) => c.faceOfReport);
    expect(ready.length).toBeGreaterThan(0);
    for (const c of ready) {
      expect(c.answer).toBe("ready");
      const f = run.findings.find((x) => x.id === c.findingId)!;
      expect(cardIsDisputable(c, f.class)).toBe(true);
    }
  });

  it("the documents page walks only the cards that need an answer and skips to review when none do", () => {
    const page = readFileSync("app/documents/page.tsx", "utf8");
    expect(page).toContain("const pendingCards = cards.filter((c) => !c.faceOfReport);");
    expect(page).toContain("const card = pendingCards[cardIndex];");
    expect(page).not.toContain("cardIndex + 1 < cards.length");
    expect(page).toContain('all.every((c) => c.faceOfReport) ? "review" : "confirm"');
    expect(page).toContain("ready with no answer needed");
  });
});

describe("letter navigation", () => {
  it("an open letter has Previous / Next letter buttons and a stale letter id is refreshed, not an error", () => {
    const page = readFileSync("app/documents/page.tsx", "utf8");
    expect(page).toContain("Next letter →");
    expect(page).toContain("← Previous letter");
    expect(page).toContain("res.status === 404 && !retried");
    expect(page).toContain('getElementById("open-letter")');
  });
});
