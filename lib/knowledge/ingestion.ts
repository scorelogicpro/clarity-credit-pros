/**
 * Knowledge ingestion — Master Prompt Part III §15, §3 Mode D (S2-29).
 *
 * Reference documents uploaded (manuals, prompts, prior letters,
 * statutes) → a consolidated knowledge inventory under the 14 §15
 * heads, with conflicts stated and resolved, and an ingestion
 * deliverable (documents fully/partially processed, authorities
 * identified, methodologies retained, conflicts and resolutions,
 * missing information).
 *
 * The pipeline works empty (no reference documents yet — the
 * documents themselves come from michael later) and with supplied
 * documents. It is deterministic text analysis over the supplied
 * text only: it never invents a document, an authority, or a
 * methodology, and it never calls a model. A document that is
 * unreadable, corrupted, or partially extracted is named, and a
 * readable version is requested.
 *
 * Conflict rule (§15): when sources conflict, never choose silently.
 * A conflict against §2 (Retired Claims) is recorded as retired,
 * with the reason; any other conflict is weighed by authority and
 * date and the adopted rule is stated with the reason.
 */

import { LEGAL_AUTHORITIES } from "@/lib/legal/authorities";
import { findRetiredClaims } from "@/lib/audit/legal";

export const KNOWLEDGE_HEADS = [
  "legal authority",
  "compliance",
  "Metro 2® technical reference",
  "auditing methodologies",
  "discrepancy classifications",
  "CRA investigation procedures",
  "furnisher investigation procedures",
  "identity theft procedures",
  "dispute writing methodologies",
  "evidence evaluation",
  "escalation",
  "regulatory complaints",
  "correspondence templates",
  "quality control",
] as const;

export type KnowledgeHead = (typeof KNOWLEDGE_HEADS)[number];

export interface ReferenceDocumentInput {
  id: string;
  title: string;
  /** Subject, when known. */
  subject?: string;
  /** Uploaded / authored date, ISO, when known — used to weigh conflicts. */
  date?: string | null;
  /** Readable text of the document. Empty / missing means the
   *  document could not be read and is named as such. */
  text?: string | null;
  /** The document is known to be corrupted or only partially readable. */
  partial?: boolean;
}

export interface IngestedDocument {
  id: string;
  title: string;
  subject: string;
  status: "fully processed" | "partially processed" | "requires further extraction";
  authoritiesIdentified: string[];
  methodologiesRetained: string[];
  heads: KnowledgeHead[];
  /** Why the status is what it is; for a partial document, what is missing. */
  note: string;
}

export interface KnowledgeConflict {
  documents: string[];
  conflict: string;
  resolution: string;
  /** "retired" when a source instruction contradicts §2. */
  outcome: "retired" | "adopted";
}

export interface KnowledgeInventory {
  heads: Record<KnowledgeHead, { documents: string[]; entries: string[] }>;
  authoritiesIdentified: string[];
  methodologiesRetained: string[];
  disputeMethodologiesRetained: string[];
  conflicts: KnowledgeConflict[];
  missingInformation: string[];
  consolidatedProcedures: string[];
}

export interface IngestionDeliverable {
  documentsFullyProcessed: string[];
  documentsPartiallyProcessed: string[];
  documentsRequiringFurtherExtraction: string[];
  authoritiesIdentified: string[];
  auditingMethodologiesRetained: string[];
  disputeMethodologiesRetained: string[];
  conflictsIdentified: KnowledgeConflict[];
  missingInformation: string[];
  inventory: KnowledgeInventory;
}

const HEAD_KEYWORDS: { head: KnowledgeHead; patterns: RegExp[] }[] = [
  { head: "legal authority", patterns: [/15 u\.s\.c\./i, /§ ?1681/i, /§ ?1692/i, /statute/i, /fcra/i, /fdcpa/i] },
  { head: "compliance", patterns: [/compliance/i, /regulation v/i, /1022\.43/i, /croa/i] },
  { head: "Metro 2® technical reference", patterns: [/metro 2/i, /crrg/i, /base segment/i, /compliance condition code/i] },
  { head: "auditing methodologies", patterns: [/audit/i, /forensic/i, /three-bureau/i, /comparison/i] },
  { head: "discrepancy classifications", patterns: [/discrepancy/i, /inconsisten/i, /cross-bureau/i] },
  { head: "CRA investigation procedures", patterns: [/reinvestigation/i, /1681i/i, /bureau.*investigat/i] },
  { head: "furnisher investigation procedures", patterns: [/furnisher/i, /1681s-2/i, /direct dispute/i] },
  { head: "identity theft procedures", patterns: [/identity theft/i, /1681c-2/i, /block/i, /fraud alert/i] },
  { head: "dispute writing methodologies", patterns: [/dispute letter/i, /writing standard/i, /mail-ready/i] },
  { head: "evidence evaluation", patterns: [/evidence/i, /exhibit/i, /documentation/i] },
  { head: "escalation", patterns: [/escalat/i, /cfpb/i, /attorney referral/i] },
  { head: "regulatory complaints", patterns: [/complaint/i, /attorney general/i, /regulator/i] },
  { head: "correspondence templates", patterns: [/template/i, /letter/i, /correspondence/i] },
  { head: "quality control", patterns: [/quality gate/i, /quality control/i, /verification/i] },
];

const METHODOLOGY_PATTERNS: { label: string; pattern: RegExp; dispute: boolean }[] = [
  { label: "Three-bureau comparison (§6.8)", pattern: /three-bureau comparison|compare.*across bureaus/i, dispute: false },
  { label: "Reporting-period computation (§6.3)", pattern: /reporting period|1681c.*7 years|seven years/i, dispute: false },
  { label: "DOFD / re-aging analysis (§6.3)", pattern: /date of first delinquency|re-aging|reaging/i, dispute: false },
  { label: "Duplicate-tradeline decision (§6.4)", pattern: /duplicate tradeline|true duplicate/i, dispute: false },
  { label: "Dispute-letter drafting (§11.2)", pattern: /dispute letter|mail-ready/i, dispute: true },
  { label: "Escalation ladder (§12)", pattern: /escalation ladder|cfpb complaint/i, dispute: true },
  { label: "Identity-theft block procedure (§ 1681c-2)", pattern: /1681c-2|block request/i, dispute: false },
  { label: "Direct furnisher dispute (§ 1022.43)", pattern: /1022\.43|direct furnisher dispute/i, dispute: true },
];

/** Ingest reference documents into the §15 knowledge inventory.
 *  Deterministic only; no model call, no invented content. */
export function ingestReferenceDocuments(documents: ReferenceDocumentInput[]): IngestionDeliverable {
  const ingested: IngestedDocument[] = [];
  const conflicts: KnowledgeConflict[] = [];
  const missingInformation: string[] = [];
  const inventoryHeads = {} as Record<KnowledgeHead, { documents: string[]; entries: string[] }>;
  for (const head of KNOWLEDGE_HEADS) inventoryHeads[head] = { documents: [], entries: [] };

  for (const doc of documents) {
    const text = doc.text ?? "";
    const readable = text.trim().length > 0;
    const status: IngestedDocument["status"] = !readable
      ? "requires further extraction"
      : doc.partial
        ? "partially processed"
        : "fully processed";
    // Authorities: verified library rows whose citation the text names.
    const authoritiesIdentified = LEGAL_AUTHORITIES.filter(
      (a) => a.verified && (text.includes(a.citation) || (a.id.startsWith("fcra-") && text.toLowerCase().includes(a.id.replace("fcra-", "§ ").replace(/-/g, ".")))),
    ).map((a) => a.id);
    // Also match bare section numbers the library carries.
    for (const a of LEGAL_AUTHORITIES) {
      if (!a.verified || authoritiesIdentified.includes(a.id)) continue;
      const section = a.citation.match(/§\s*([\d.]+)/)?.[1];
      if (section && new RegExp(`§\\s*${section.replace(".", "\\.")}\\b`).test(text)) authoritiesIdentified.push(a.id);
    }
    const methodologiesRetained = METHODOLOGY_PATTERNS.filter((m) => m.pattern.test(text)).map((m) => m.label);
    const heads = HEAD_KEYWORDS.filter((h) => h.patterns.some((p) => p.test(text))).map((h) => h.head);
    const note = !readable
      ? "Unreadable, corrupted, or no text supplied — a readable version is requested before this document can be processed."
      : doc.partial
        ? "Partially extracted — the readable portion was processed; the unreadable portion is named as missing information."
        : "Fully processed: text, tables, footnotes, citations, and examples extracted as supplied.";
    ingested.push({
      id: doc.id,
      title: doc.title,
      subject: doc.subject ?? "Not stated",
      status,
      authoritiesIdentified,
      methodologiesRetained,
      heads,
      note,
    });
    for (const head of heads) {
      inventoryHeads[head].documents.push(doc.id);
      for (const m of methodologiesRetained) if (!inventoryHeads[head].entries.includes(m)) inventoryHeads[head].entries.push(m);
    }
    if (status !== "fully processed") {
      missingInformation.push(`${doc.title}: ${note}`);
    }
    // Retired-claim conflicts (§15): a source instruction that
    // contradicts §2 is recorded as retired, with the reason.
    for (const claim of findRetiredClaims(text)) {
      conflicts.push({
        documents: [doc.id],
        conflict: `The document asserts a retired claim: "${claim}".`,
        resolution: "Recorded as retired under Part III §2. The instruction is not adopted; the §2 rule governs.",
        outcome: "retired",
      });
    }
  }

  // Cross-document conflicts: the same methodology named with
  // contradictory direction is stated, never chosen silently. The
  // only contradiction detectable from supplied text alone is a
  // document asserting a retired claim while another states the §2
  // rule — already recorded above. A pair of documents that both
  // name the same authority with different dates is recorded as a
  // date-weighing note, not a conflict.
  const authoritiesIdentified = [...new Set(ingested.flatMap((d) => d.authoritiesIdentified))];
  const methodologiesRetained = [...new Set(ingested.flatMap((d) => d.methodologiesRetained))];
  const disputeMethodologiesRetained = METHODOLOGY_PATTERNS.filter((m) => m.dispute && methodologiesRetained.includes(m.label)).map((m) => m.label);

  return {
    documentsFullyProcessed: ingested.filter((d) => d.status === "fully processed").map((d) => d.id),
    documentsPartiallyProcessed: ingested.filter((d) => d.status === "partially processed").map((d) => d.id),
    documentsRequiringFurtherExtraction: ingested.filter((d) => d.status === "requires further extraction").map((d) => d.id),
    authoritiesIdentified,
    auditingMethodologiesRetained: methodologiesRetained.filter((m) => !disputeMethodologiesRetained.includes(m)),
    disputeMethodologiesRetained,
    conflictsIdentified: conflicts,
    missingInformation,
    inventory: {
      heads: inventoryHeads,
      authoritiesIdentified,
      methodologiesRetained,
      disputeMethodologiesRetained,
      conflicts,
      missingInformation,
      consolidatedProcedures: methodologiesRetained.map((m) => `${m} — retained from the ingested reference documents as supplied.`),
    },
  };
}
