/**
 * The v2.0 FINAL REPORT FORMAT, built from a forensic-auditor-v2 run.
 * Pure (no server imports) so the audit page and the API share it.
 * A v2.0 finding is reported once with every bureau it affects; the
 * run stores one Finding per bureau for letters, so this view groups
 * them back by finding code.
 */
import type { AuditRun, Bureau, Finding, ForensicV2FindingMeta } from "../types";

export interface V2FindingView extends ForensicV2FindingMeta {
  account: string;
  findingIds: string[];
  page: string;
}

export interface V2ReportView {
  consumerReports: string;
  auditDate: string;
  riskScore: number;
  riskArithmetic: string;
  totals: { all: number; nearCertain: number; high: number; moderate: number; low: number };
  byLaw: { metro2: number; fcra: number; facta605b: number; ecoa: number; fdcpaRegF: number };
  furnisherExposure: string;
  bureauExposure: string;
  projected: { cycle1: number; later: number };
  top10: (V2FindingView & { rank: number; daysToResult: number })[];
  matrix: V2FindingView[];
  debtChains: NonNullable<AuditRun["forensicV2"]>["debtChains"];
  obsolescence: { account: string; bureaus: Bureau[]; date: string }[];
  noDisputeBasis: NonNullable<AuditRun["forensicV2"]>["noDisputeBasis"];
  documentsToObtain: NonNullable<AuditRun["forensicV2"]>["documentsToObtain"];
  sequence: { track: string; when: string; action: string; items: string[] }[];
  quality: { scopes: number; modelCalls: number; failedScopes: string[]; dropped: number; downgraded: number };
}

const WEIGHT: Record<string, number> = { "Near Certain": 1, High: 0.75, Moderate: 0.5, Low: 0.25 };

/** Days to a result per fastest path (statutory clocks in the prompt). */
export function daysToResult(path: string): number {
  if (/605B|block/i.test(path)) return 4;
  if (/obsolesc/i.test(path)) return 30;
  if (/MOV/i.test(path)) return 45;
  if (/CFPB/i.test(path)) return 60;
  if (/litigation/i.test(path)) return 90;
  return 30;
}

function accountName(run: AuditRun, f: Finding): string {
  const acct = run.accounts.find((a) => a.permanentId === f.accountPermanentId);
  if (acct) {
    const n = acct.input.accountLastFour ? `ending ${acct.input.accountLastFour}` : acct.input.accountNumberPrefix ? `beginning ${acct.input.accountNumberPrefix}` : "number not printed";
    return `${acct.input.creditor} | ${n}`;
  }
  return f.itemPermanentId;
}

export function buildV2ReportView(run: AuditRun): V2ReportView | null {
  const meta = run.forensicV2;
  if (!meta) return null;
  const byCode = new Map<string, V2FindingView>();
  for (const f of run.findings) {
    if (!f.v2) continue;
    const key = `${f.v2.findingCode}|${f.v2.violation}`;
    const existing = byCode.get(key);
    if (existing) {
      existing.findingIds.push(f.id);
      continue;
    }
    byCode.set(key, { ...f.v2, account: accountName(run, f), findingIds: [f.id], page: f.exhibit.split("—").pop()?.trim() ?? "" });
  }
  const all = [...byCode.values()].sort((a, b) => b.severityScore - a.severityScore);
  const count = (p: string) => all.filter((f) => f.deletionProbability === p).length;
  const law = (re: RegExp) => all.filter((f) => f.statutes.some((s) => re.test(s)) || (re.source.includes("Metro") && f.metro2Fields.length > 0)).length;
  const top10 = [...all]
    .map((f) => ({ ...f, daysToResult: daysToResult(f.fastestPath) }))
    .sort((a, b) => (WEIGHT[b.deletionProbability] * b.severityScore) / b.daysToResult - (WEIGHT[a.deletionProbability] * a.severityScore) / a.daysToResult)
    .slice(0, 10)
    .map((f, i) => ({ ...f, rank: i + 1 }));
  const cycle1Accounts = new Set<string>();
  const cycle1Ids = new Set(
    run.findings.filter((f) => f.v2 && !f.needsConfirmation).map((f) => f.id),
  );
  for (const f of all) if (f.findingIds.some((id) => cycle1Ids.has(id))) cycle1Accounts.add(f.account);
  const privateRight = all.filter((f) => f.privateRight);
  const furnisherItems = privateRight.filter((f) => /furnisher|collector|multiple/i.test(f.liableParty));
  const bureauItems = all.filter((f) => /bureau|multiple/i.test(f.liableParty));
  const track = (re: RegExp) => all.filter((f) => re.test(f.fastestPath));
  const names = (fs: V2FindingView[]) => [...new Set(fs.map((f) => `${f.account} (${f.bureaus.join(", ")})`))];
  const sequence = [
    { track: "Track A — Identity and Obsolescence", when: "Day 0", action: "§605B identity-theft blocks, obsolescence demands, public-record deletions, personal-information cleanup", items: names(track(/605B|obsolesc/i)) },
    { track: "Track B — Collectors", when: "Day 0", action: "FDCPA §1692g validation / §1692e(8) dispute-notation demand", items: names(track(/FDCPA|validation/i)) },
    { track: "Track C — Direct Furnisher", when: "Day 0", action: "Reg V §1022.43 direct disputes with field-level specifics", items: names(track(/1022\.43|direct furnisher/i)) },
    { track: "Phase 1–2 — Bureau §611 disputes", when: "Day 1–5", action: "One letter per bureau, at most 6 items per letter per cycle, CROSS-BUREAU and INTERNAL evidence first", items: names(all.filter((f) => /611|bureau/i.test(f.fastestPath))) },
    { track: "Phase 3 — Results and Method of Verification", when: "Day 31–45", action: "§1681i(a)(7) MOV for verified items; §1681i(a)(5)(A) deletion demand for items not answered in 30/45 days", items: names(track(/MOV/i)) },
    { track: "Phase 4–5 — Furnisher §1681s-2(b) and CFPB", when: "Day 46–60", action: "Furnisher notice citing the bureau dispute; CFPB complaints against bureau and furnisher separately", items: names(track(/CFPB/i)) },
    { track: "Phase 6 — Executive and litigation-ready", when: "Day 61+", action: "Executive escalation; litigation-ready packet with violation matrix and damages log", items: names(track(/litigation/i)) },
  ];
  return {
    consumerReports: run.reports.map((r) => `${r.bureau} ${r.reportDate}`).join(" · "),
    auditDate: meta.auditDate,
    riskScore: meta.riskScore,
    riskArithmetic: meta.riskArithmetic,
    totals: { all: all.length, nearCertain: count("Near Certain"), high: count("High"), moderate: count("Moderate"), low: count("Low") },
    byLaw: {
      metro2: all.filter((f) => f.metro2Fields.length > 0).length,
      fcra: law(/1681(?!c-2)/),
      facta605b: law(/1681c-2|605B/),
      ecoa: law(/1691|1002|ECOA/),
      fdcpaRegF: law(/1692|1006|Reg(ulation)? F/),
    },
    furnisherExposure: furnisherItems.length > 0 ? `${furnisherItems.length} private-right finding(s) against furnishers/collectors (§1681s-2(b) after a bureau dispute; §1692k for collectors).` : "No private-right furnisher findings.",
    bureauExposure: bureauItems.length > 0 ? `${bureauItems.length} finding(s) implicate bureau duties (§1681e(b) accuracy; §1681i reinvestigation).` : "No bureau-duty findings.",
    projected: { cycle1: Math.min(cycle1Accounts.size, 6 * Math.max(1, run.bureausReceived.length)), later: Math.max(0, cycle1Accounts.size - 6 * Math.max(1, run.bureausReceived.length)) },
    top10,
    matrix: all,
    debtChains: meta.debtChains,
    obsolescence: all
      .filter((f) => f.obsolescenceDate)
      .map((f) => ({ account: f.account, bureaus: f.bureaus, date: f.obsolescenceDate! }))
      .sort((a, b) => (a.date < b.date ? -1 : 1)),
    noDisputeBasis: meta.noDisputeBasis,
    documentsToObtain: meta.documentsToObtain,
    sequence,
    quality: { scopes: meta.scopes, modelCalls: meta.modelCalls, failedScopes: meta.failedScopes, dropped: meta.droppedFindings, downgraded: meta.downgradedFindings },
  };
}
