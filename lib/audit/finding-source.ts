/**
 * Where a run's findings come from. Production: Forensic Auditor v2.0
 * only (RunAuditInput.forensicV2). A run without v2.0 findings is
 * refused — there is no rule-engine fallback. Tests register a
 * synthetic-finding fixture here (tests/support/legacy-rules) to
 * exercise the downstream letter, card and plan code.
 */
import type { AuditLead, AuditRun, ComparisonTable, ExtractedAccount, Finding, ReportDocument } from "./types";

export interface FindingSourceInput {
  documents: ReportDocument[];
  asOf: Date;
  accounts: ExtractedAccount[];
  comparison: ComparisonTable[];
  accountIdsByMatchKey: Record<string, Partial<Record<string, string>>>;
  options: ReclassifyOptions & {
    legalName?: string | null;
    expectedBankruptcyChapter?: string | null;
    identityTheftBlockRequests?: { itemPermanentId: string; complete: boolean; blocked: boolean }[];
    freezeConfirmations?: { bureau: import("@/lib/onboarding/first-look").Bureau; effectiveDate: string; kind: "freeze" | "fraud_alert" }[];
  };
}

export interface ReclassifyOptions {
  collectorNoticeDates?: Record<string, string>;
  todayIso?: string;
  blockReadyItemIds?: string[];
  documentaryProofItemIds?: string[];
  unsupportedItemIds?: string[];
}

export interface TestFindingSource {
  run(input: FindingSourceInput): { leads: AuditLead[]; findings: Finding[] };
  reclassify(run: AuditRun, leads: AuditLead[], options: ReclassifyOptions & { accountIdsByMatchKey: FindingSourceInput["accountIdsByMatchKey"] }): Finding[];
}

let testSource: TestFindingSource | null = null;

export function __setFindingSourceForTests(source: TestFindingSource | null): void {
  testSource = source;
}

export function testFindingSource(): TestFindingSource | null {
  return testSource;
}

export const AUDIT_MODEL_REQUIRED =
  "The audit runs on Forensic Auditor v2.0, which needs the Anthropic model (ANTHROPIC_API_KEY). No audit was run.";
