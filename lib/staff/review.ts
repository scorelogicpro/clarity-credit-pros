/**
 * Side-by-side review screen — Master Prompt Part VII.2, exit
 * test 32.
 *
 * The document on the left; on the right, for the statement under
 * the cursor, its source — the exhibit from the consumer's report
 * with the value marked, the consumer-confirmed fact with its
 * timestamp, and the legal authority row with its verification date.
 *
 * Statements are derived from the stored finding records behind the
 * document — never re-typed by hand — so the screen can only show
 * what the audit actually found. A rejection returns the document
 * to drafting with the reason stored.
 */

import { listAudits } from "@/lib/audit/store";
import { findAuthority } from "@/lib/legal/authorities";
import { getConfirmationSet, getDocument } from "@/lib/documents/store";
import type { Finding } from "@/lib/audit/types";
import { getDocumentReview } from "./store";
import type { ReviewScreen, ReviewStatement, StaffMember } from "./types";
import { hasRelease, rejectItem, releaseItem, releaseRequired } from "./release";

export function buildReviewScreen(documentId: string): ReviewScreen {
  const doc = getDocument(documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  const run = listAudits().find((r) => r.id === doc.auditRunId);
  const set = getConfirmationSet(doc.confirmationSetId);
  const review = getDocumentReview(documentId);

  const findings: Finding[] = [];
  for (const findingId of doc.findingIds) {
    const found = run?.findings.find((f) => f.id === findingId);
    if (found) findings.push(found);
  }

  const statements: ReviewStatement[] = [];
  for (const finding of findings) {
    const item = run?.items.find((i) => i.permanentId === finding.itemPermanentId);
    const card = set?.cards.find((c) => c.findingId === finding.id);
    const base = {
      exhibit: finding.exhibit,
      bureau: finding.bureau,
      pageNumber: item?.pageNumber ?? null,
      reportedValue: finding.reportedValue,
      confirmedFact: null as string | null,
      confirmedAt: null as string | null,
      authorityId: null as string | null,
      authorityCitation: null as string | null,
      authorityVerificationDate: null as string | null,
    };
    statements.push({
      kind: "reported_value",
      text: `Reported value — ${finding.fieldName}: ${finding.reportedValue} (${finding.bureau})`,
      findingId: finding.id,
      source: { ...base },
    });
    statements.push({
      kind: "conflict",
      text: finding.detail,
      findingId: finding.id,
      source: { ...base },
    });
    statements.push({
      kind: "remedy",
      text: `Remedy — ${finding.remedy}${finding.correctedValue ? `: correct to ${finding.correctedValue}` : ""}.`,
      findingId: finding.id,
      source: { ...base },
    });
    if (card) {
      statements.push({
        kind: "confirmation",
        text: card.answer === null
          ? `Consumer has not answered yet — "${card.question}"`
          : `Consumer answered "${card.answer}" to "${card.question}"`,
        findingId: finding.id,
        source: {
          ...base,
          confirmedFact: card.answer === null ? null : `Answer "${card.answer}" to "${card.question}"`,
          confirmedAt: card.answeredAt ?? null,
        },
      });
    }
    for (const authorityId of finding.authorityIds) {
      const authority = findAuthority(authorityId);
      if (!authority) continue;
      statements.push({
        kind: "authority",
        text: `${authority.citation} — ${authority.substance}`,
        findingId: finding.id,
        source: {
          ...base,
          authorityId: authority.id,
          authorityCitation: authority.citation,
          authorityVerificationDate: authority.verificationDate,
        },
      });
    }
  }

  return {
    documentId: doc.id,
    documentVersion: doc.version,
    letter: doc.letter,
    title: doc.title,
    recipientName: doc.recipientName,
    consumerId: doc.consumerId,
    readiness: doc.readiness,
    gatePassed: doc.qualityGate.passed,
    gateFailures: [...doc.qualityGate.failures],
    reviewState: review?.state ?? "awaiting_review",
    statements,
    bodyLines: doc.body.split("\n").filter((line) => line.trim().length > 0),
    // S6-10 (VII.2): the statement under the cursor. Each body line
    // maps to the statements whose finding it states — matched on
    // the stored record, never on free text: the line names the
    // finding's permanent item id, prints its reported value, or
    // cites its authority. A line that states no finding maps to
    // no statement, and a statement whose finding no line names
    // maps to no line — the linkage is honest about what it can
    // prove, not padded to look complete.
    lineStatementMap: lineStatementMap(doc.body.split("\n").filter((line) => line.trim().length > 0), statements, findings),
  };
}

/**
 * S6-10: for each body line, the indexes of the statements that
 * state the finding the line is about. Matching is on stored
 * identifiers: the finding's permanent item id, its reported value
 * (when the line prints it), or the authority citation for
 * authority statements.
 */
export function lineStatementMap(
  bodyLines: string[],
  statements: ReviewStatement[],
  findings: Finding[],
): number[][] {
  const byFinding = new Map<string, Finding>();
  for (const f of findings) byFinding.set(f.id, f);
  return bodyLines.map((line) => {
    const matched: number[] = [];
    statements.forEach((st, idx) => {
      if (!st.findingId) return;
      const finding = byFinding.get(st.findingId);
      if (!finding) return;
      const citesAuthority =
        st.kind === "authority" &&
        st.source.authorityCitation !== null &&
        line.includes(st.source.authorityCitation);
      const namesItem = line.includes(finding.itemPermanentId);
      const printsValue =
        finding.reportedValue.length > 0 && line.includes(finding.reportedValue);
      if (citesAuthority || namesItem || printsValue) matched.push(idx);
    });
    return matched;
  });
}

/** Statements for the body line under the cursor (S6-10). */
export function statementsForLine(screen: ReviewScreen, lineIndex: number): ReviewStatement[] {
  const indexes = screen.lineStatementMap?.[lineIndex] ?? [];
  return indexes.map((i) => screen.statements[i]).filter(Boolean);
}

/** Release a document for sending (VII.2). Refuses when the quality
 *  gate failed, when the document is not mail-ready, or when a
 *  gated item inside it has no release yet. */
export function releaseDocument(documentId: string, reviewer: StaffMember) {
  const doc = getDocument(documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  if (!doc.qualityGate.passed) {
    throw new Error(`Document ${documentId} failed the quality gate (${doc.qualityGate.failures.join(" ")}). It cannot be released.`);
  }
  if (doc.readiness !== "MAIL-READY") {
    throw new Error(`Document ${documentId} is not mail-ready (${doc.readiness}). It cannot be released.`);
  }
  // Every gated finding inside the document needs its own release
  // first; the document release is the final step, not a bypass.
  for (const findingId of doc.findingIds) {
    const key = `finding:${findingId}`;
    if (releaseRequired(key).required && !hasRelease(key, doc.version)) {
      throw new Error(`RELEASE_REQUIRED: Low-confidence finding ${findingId} in document ${documentId} has no staff release yet. Release the finding first.`);
    }
  }
  return releaseItem(`document:${documentId}`, reviewer, { documentVersion: doc.version });
}

/** Reject a document (VII.2, test 32). The reason is required; the
 *  document returns to drafting with the reason stored. */
export function rejectDocument(documentId: string, reviewer: StaffMember, reason: string) {
  const doc = getDocument(documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  return rejectItem(`document:${documentId}`, reviewer, reason, { documentVersion: doc.version });
}
