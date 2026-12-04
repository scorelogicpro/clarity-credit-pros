/**
 * Game-plan freshness — C-M5 (MASTER-AUDIT-REPORT.md §6).
 *
 * The game plan is built from one stored audit run. A re-upload
 * replaces the session's stored report documents, so a run built
 * before the latest extraction can show old findings, sequencing,
 * and counts. The documents page re-runs the audit on each visit;
 * the game plan used to load the stored run without checking.
 *
 * Freshness is decided from two timestamps that already exist once
 * the extraction is stamped (see lib/onboarding/store.ts
 * `extractionCompletedAt`, set by the extraction pipeline on a
 * successful read):
 *   - extractionCompletedAt: when the latest extraction finished
 *     (the stored documents it produced).
 *   - auditRunCreatedAt: AuditRun.createdAt, when the stored run
 *     was built from those documents.
 *
 * The plan is stale only when the extraction is PROVABLY newer
 * than the run: status "ready" and both timestamps valid ISO dates
 * with extractionCompletedAt strictly after auditRunCreatedAt.
 * Anything unprovable is NOT stale — a missing timestamp (legacy
 * sessions predate the stamp), an unparseable one, or an extraction
 * that is still reading / failed. That conservatism matters:
 * a failed re-upload never overwrites the previous ready documents
 * (extraction-pipeline module header), so the stored plan still
 * matches the stored reports in that state, and a "reading"
 * extraction has not produced new documents yet. Equal timestamps
 * are current: the run was built from exactly that extraction.
 */

export type ExtractionStatus = "idle" | "reading" | "ready" | "failed";

export interface GamePlanFreshnessInput {
  /** GET /api/onboarding/extraction `status`. */
  extractionStatus: ExtractionStatus | string | null | undefined;
  /** GET /api/onboarding/extraction `completedAt` (ISO string), or null. */
  extractionCompletedAt: string | null | undefined;
  /** The stored audit run's `createdAt` (ISO string), or null. */
  auditRunCreatedAt: string | null | undefined;
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** True only when the stored plan was built from an older extraction
 *  than the one now stored — the plan must be rebuilt, never served. */
export function isGamePlanStale(input: GamePlanFreshnessInput): boolean {
  if (input.extractionStatus !== "ready") return false;
  const extractedAt = parseTimestamp(input.extractionCompletedAt);
  const runAt = parseTimestamp(input.auditRunCreatedAt);
  if (extractedAt === null || runAt === null) return false;
  return extractedAt > runAt;
}
