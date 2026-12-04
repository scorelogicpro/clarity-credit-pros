/**
 * MFSN 3B JSON -> one plain-text credit report per bureau.
 *
 * The audit engine already reads plain-text reports (a .txt upload goes
 * through lib/audit/report-text + the extraction pipeline). Rendering the
 * provider view as labelled text lets a pulled report take the exact same
 * path as an uploaded one — extraction, permanent IDs, the §6 checks,
 * the three-bureau comparison and the documents engine — without this
 * code depending on MFSN's (unpublished) field names. Every key/value
 * MFSN returns is carried through, in order, with readable labels.
 *
 * Safety: any full 9-digit SSN pattern is reduced to its last four
 * before the text exists anywhere (defence in depth; the documents
 * quality gate also refuses full SSNs).
 */
import type { Bureau } from "@/lib/onboarding/first-look";
import type { MfsnProviderView } from "./client";

/** Bureau codes and names as MFSN may label a provider view (case, spaces and punctuation ignored). */
const BUREAU: Record<string, Bureau> = {
  EFX: "Equifax", EQF: "Equifax", EQUIFAX: "Equifax",
  EXP: "Experian", XPN: "Experian", EXPERIAN: "Experian",
  TU: "TransUnion", TUC: "TransUnion", TRANSUNION: "TransUnion",
};

export function bureauFor(provider: string): Bureau | null {
  return BUREAU[provider.toUpperCase().replace(/[^A-Z]/g, "")] ?? null;
}

const SECTION_TITLES: Record<string, string> = {
  subject: "PERSONAL INFORMATION",
  score: "CREDIT SCORE",
  scores: "CREDIT SCORES",
  tradelines: "ACCOUNTS",
  accounts: "ACCOUNTS",
  inquiries: "INQUIRIES",
  publicRecords: "PUBLIC RECORDS",
  collections: "COLLECTIONS",
  employment: "EMPLOYMENT",
  addresses: "ADDRESSES",
};

const ITEM_NOUN: Record<string, string> = {
  tradelines: "Account",
  accounts: "Account",
  inquiries: "Inquiry",
  publicRecords: "Public record",
  collections: "Collection",
  addresses: "Address",
  employment: "Employer",
};

/** "dateOfFirstDelinquency" -> "Date Of First Delinquency"; "SSN" stays "SSN". */
export function labelFor(key: string): string {
  if (/^[A-Z0-9_]+$/.test(key)) return key.replace(/_/g, " ");
  return key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function maskSsns(text: string): string {
  return text.replace(/\b(\d{3})[- ]?(\d{2})[- ]?(\d{4})\b/g, (_m, _a, _b, last) => `XXX-XX-${last}`);
}

function scalar(v: unknown): string {
  if (v === null || v === undefined || v === "") return "(not reported)";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

function render(value: unknown, key: string, depth: number, out: string[]): void {
  const pad = "  ".repeat(depth);
  if (Array.isArray(value)) {
    if (value.length === 0) {
      out.push(`${pad}${labelFor(key)}: none reported`);
      return;
    }
    if (value.every((v) => v === null || typeof v !== "object")) {
      out.push(`${pad}${labelFor(key)}: ${value.map(scalar).join("; ")}`);
      return;
    }
    const noun = ITEM_NOUN[key] ?? labelFor(key).replace(/s$/, "");
    value.forEach((item, i) => {
      out.push(`${pad}${noun} ${i + 1}`);
      render(item, "", depth + 1, out);
    });
    return;
  }
  if (value && typeof value === "object") {
    if (key) out.push(`${pad}${labelFor(key)}`);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v && typeof v === "object") render(v, k, key ? depth + 1 : depth, out);
      else out.push(`${"  ".repeat(key ? depth + 1 : depth)}${labelFor(k)}: ${scalar(v)}`);
    }
    return;
  }
  out.push(`${pad}${labelFor(key)}: ${scalar(value)}`);
}

export interface RenderedBureauReport {
  bureau: Bureau;
  providerReportId: string | null;
  reportDate: string | null;
  text: string;
  synthetic: boolean;
}

function isoDate(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function renderBureauReport(view: MfsnProviderView): RenderedBureauReport | null {
  const bureau = bureauFor(view.provider);
  if (!bureau) return null;
  const reportDate = isoDate(view.summary?.reportGenerated);
  const synthetic = typeof view.synthetic === "string";
  const lines: string[] = [];
  if (synthetic) lines.push(String(view.synthetic), "");
  lines.push(
    `${bureau.toUpperCase()} CREDIT REPORT`,
    `Source: MyFreeScoreNow three-bureau report (pulled with the consumer's written authorization)`,
    `Bureau: ${bureau}`,
    `Report ID: ${view.summary?.id ?? "(not reported)"}`,
    `Report date: ${reportDate ?? "(not reported)"}`,
    "",
  );
  for (const [key, value] of Object.entries(view)) {
    if (key === "provider" || key === "synthetic") continue;
    const title = SECTION_TITLES[key] ?? labelFor(key).toUpperCase();
    lines.push(`=== ${title} ===`);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v && typeof v === "object") render(v, k, 0, lines);
        else lines.push(`${labelFor(k)}: ${scalar(v)}`);
      }
    } else {
      render(value, key, 0, lines);
    }
    lines.push("");
  }
  return {
    bureau,
    providerReportId: typeof view.summary?.id === "string" ? view.summary.id : null,
    reportDate,
    text: maskSsns(lines.join("\n")),
    synthetic,
  };
}
