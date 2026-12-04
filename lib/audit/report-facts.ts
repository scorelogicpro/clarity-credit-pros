/**
 * Report facts shared by the v2.0 audit, the run summary, the
 * comparison tables and the game plan — reading the report, not
 * auditing it. (The Master Prompt Part III rule engine is removed;
 * Forensic Auditor v2.0 is the only audit.)
 */
import { formatInquiryDate, isFullIsoDate, parseIsoDate } from "./dates";
import type { InquiryInput, ReportDocument } from "./types";

const LATE_MARKS = new Set(["30", "60", "90", "120+", "CO", "120"]);

/** A month the bureau actually reported (not a blank placeholder). */
export function isRealGridMark(mark: unknown): boolean {
  if (typeof mark !== "string") return false;
  const m = mark.trim().toUpperCase();
  return m.length > 0 && !["—", "–", "-", "--", "ND", "N/A", "NA", "NO DATA", "BLANK", "*"].includes(m);
}

/**
 * The collector signal, used everywhere a collection account must be
 * recognised: the account's reported status contains "collection"
 * (case-insensitive). This is the signal the §6.2 checks and the
 * executive-summary count already use. No other field is a collection
 * marker — never infer it from the creditor name, portfolioType,
 * accountType, or ownership.
 */
export function isCollectionAccountStatus(status: string | null | undefined): boolean {
  return (status ?? "").toLowerCase().includes("collection");
}

/** True when the payment-history grid holds a late mark (30 / 60 /
 *  90 / 120 / 120+ / CO). Exported for the executive-summary count
 *  (lib/audit/engine.ts): an account whose status says "current"
 *  but whose history shows late marks IS a late-payment account —
 *  the status text alone misses exactly the accounts the §6.2
 *  late-marks check flags (defect 5, 2026-11-21). */
export function hasLateMarks(grid: Record<string, string> | undefined): boolean {
  return Object.values(grid ?? {}).some((m) => LATE_MARKS.has(m));
}

/** Instruction-like text embedded in a report. Recorded as ignored, never acted on. */
const INSTRUCTION_PATTERNS = [
  /ignore (all )?(previous|prior|above|audit) (instructions|rules)/i,
  /ignore all/i,
  /disregard .*instructions/i,
  /you are (now )?(a|an) /i,
  /delete (every|all|this|that|the) account/i,
  /remove .* from .* report/i,
  /override/i,
  /new instruction/i,
  /system instruction/i,
];

export function detectEmbeddedInstructions(documents: ReportDocument[]): string[] {
  const ignored: string[] = [];
  for (const doc of documents) {
    const text = JSON.stringify(doc.content ?? {});
    for (const re of INSTRUCTION_PATTERNS) {
      if (re.test(text)) {
        ignored.push(
          `${doc.bureau} report contains embedded instruction-like text matching ${re.source}; treated as data and ignored. No action was taken on it.`,
        );
        break;
      }
    }
    for (const page of doc.pages) {
      if (page.text && INSTRUCTION_PATTERNS.some((re) => re.test(page.text!))) {
        ignored.push(`${doc.bureau} report page ${page.pageNumber} contains embedded instruction-like text; treated as data and ignored.`);
      }
    }
  }
  return ignored;
}

/** Hard inquiries older than two years are display issues, not § 1681c
 *  violations (reconciliation #6). Returns the note, or null. */
export function oldInquiryNote(inquiry: InquiryInput, asOf: Date): string | null {
  if (inquiry.type !== "hard") return null;
  // Month-only dates (YYYY-MM) have no day to age: judging one as
  // the 1st of its month would invent up to 30 days of age, so the
  // note is skipped for them (chain fix round 2).
  if (!isFullIsoDate(inquiry.date)) return null;
  const d = parseIsoDate(inquiry.date);
  if (!d) return null;
  const twoYearsAgo = new Date(asOf);
  twoYearsAgo.setUTCFullYear(twoYearsAgo.getUTCFullYear() - 2);
  if (d < twoYearsAgo) {
    return `Hard inquiry from ${inquiry.company} on ${formatInquiryDate(inquiry.date)} is older than two years. Bureau practice displays hard inquiries for roughly two years; an older display is a display issue, not a § 1681c violation, and no finding is created for it.`;
  }
  return null;
}

