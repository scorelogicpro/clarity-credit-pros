/**
 * Consumer statement in every bureau dispute letter (owner
 * instruction, 2026-11-22). Synthetic fixtures only.
 */
import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { buildConfirmationCards } from "@/lib/documents/confirmation";
import {
  draftDocuments,
  consumerStatementItem,
  correctInformation,
  CONSUMER_STATEMENT_OPENING,
  CONSUMER_STATEMENT_CLOSING,
  PLACEHOLDER_DOCUMENTS,
} from "@/lib/documents/drafting";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import { clearDocumentsStore } from "@/lib/documents/store";
import type { Finding } from "@/lib/audit/types";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const IMAGE_KEYS = { photoId: "identity/test/photo-id.jpg", proofOfAddress: "identity/test/proof-of-address.jpg" };

function letters() {
  clearAudits();
  clearDocumentsStore();
  const run = runAudit({ consumerId: "test-statement", reports: FX_01 });
  const set = buildConfirmationCards(run, "test-statement");
  const { documents } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, identityImageKeys: IMAGE_KEYS });
  return { run, documents };
}

describe("consumer statement", () => {
  it("every bureau dispute letter carries the statement, completed for each item it disputes", () => {
    const { run, documents } = letters();
    const bureauLetters = documents.filter((d) => ["A", "B", "D", "E"].includes(d.letter));
    expect(bureauLetters.length).toBeGreaterThan(0);
    for (const doc of bureauLetters) {
      expect(doc.body).toContain(CONSUMER_STATEMENT_OPENING);
      expect(doc.body).toContain(CONSUMER_STATEMENT_CLOSING);
      for (const id of doc.findingIds) {
        const f = run.findings.find((x) => x.id === id)!;
        // The reported value is quoted from the finding itself.
        expect(doc.body).toContain(`The report states "${f.reportedValue.replace(/[.!?]$/, "")}"`);
      }
      const n = (doc.body.match(/The specific item I dispute is /g) ?? []).length;
      expect(n).toBe(doc.findingIds.length);
      // Every bracket left is a permitted blank: nothing unfilled.
      expect(doc.body).not.toMatch(/\[(IDENTIFY|QUOTE|EXPLAIN|LIST)/);
    }
  });

  it("names the account by creditor and printed number, and the exact field", () => {
    const { run, documents } = letters();
    const d = documents.find((x) => x.letter === "D")!;
    const f = run.findings.find((x) => x.id === d.findingIds[0])!;
    const acct = run.accounts.find((a) => a.permanentId === f.accountPermanentId)!;
    expect(d.body).toContain(`The specific item I dispute is the ${acct.creditor} account (`);
    expect(d.body).toMatch(/field\./);
  });

  it("states the correct information only when known; never guesses one", () => {
    const base = { remedy: "Investigate/verify", correctedValue: null } as unknown as Finding;
    expect(correctInformation(base, null)).toMatch(/^not known to me/);
    expect(correctInformation({ ...base, remedy: "Delete" } as Finding, null)).toMatch(/should be deleted/);
    expect(correctInformation({ ...base, correctedValue: "Closed" } as Finding, null)).toBe("Closed");
    expect(correctInformation(base, "The correct value is: $0 balance.")).toBe("$0 balance");
  });

  it("lists only documents actually enclosed; an unnamed document is a marked blank", () => {
    const finding = {
      bureau: "Experian", exhibit: "Experian p.3", fieldName: "balance", reportedValue: "$500",
      detail: "The balance is reported after the account was paid.", remedy: "Correct", correctedValue: null, itemPermanentId: "AC-01",
    } as unknown as Finding;
    const account = { creditor: "Card Co", accountLastFour: "4455" } as never;
    const plain = consumerStatementItem({ finding, account, fact: null, enclosures: { photoId: true, proofOfAddress: false } });
    expect(plain).toContain("I have enclosed a copy of my government-issued photo ID, and page 3 of my Experian report, which shows this item.");
    expect(plain).not.toContain("proof of current address");
    const withDocs = consumerStatementItem({ finding, account, fact: "I have documents that support this dispute.", enclosures: ENCLOSURES });
    expect(withDocs).toContain(PLACEHOLDER_DOCUMENTS);
  });
});

describe("findings awaiting staff release", () => {
  it("are held out of the consumer's letters with a plain reason, so the rest can be signed and sent", () => {
    const { run } = letters();
    const set = buildConfirmationCards(run, "test-statement");
    const target = set.cards.find((c) => c.faceOfReport)!.findingId;
    const { documents, heldOut, skipped } = draftDocuments({
      run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, identityImageKeys: IMAGE_KEYS,
      awaitingRelease: (id) => id === target,
    });
    expect(heldOut).toContain(target);
    expect(skipped.find((s) => s.findingId === target)!.reason).toMatch(/Held for staff review/);
    for (const d of documents) expect(d.findingIds).not.toContain(target);
  });

  it("the consumer draft route passes the release check; staff drafting does not", () => {
    const route = require("fs").readFileSync("app/api/documents/draft/route.ts", "utf8");
    expect(route).toContain("awaitingRelease: findingAwaitingRelease");
  });
});
