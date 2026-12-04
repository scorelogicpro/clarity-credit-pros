/** v2.0 DISPUTE SEQUENCE cycle cap — pure, shared by the letters and the game plan. */
import type { Finding } from "../types";

/** v2.0: "Cap at 4–6 items per letter per cycle to prevent bulk-dispute
 *  frivolous flags. Sequence the rest into cycle 2." */
export const V2_ITEMS_PER_LETTER = 6;
export const CYCLE_TWO_REASON =
  "Next cycle: each bureau letter carries at most 6 items per cycle so the dispute is not treated as a bulk or frivolous dispute. This item goes in the next cycle's letter, after this cycle's results arrive.";

const TIER_RANK: Record<string, number> = { "CROSS-BUREAU": 3, INTERNAL: 3, OBSERVED: 2, INFERRED: 1, "CONSUMER-ASSERTED": 0 };
const PROB_WEIGHT: Record<string, number> = { "Near Certain": 1, High: 0.75, Moderate: 0.5, Low: 0.25 };

/** Keep the strongest V2_ITEMS_PER_LETTER items (an item = one account
 *  or one non-account entry, with all its findings): CROSS-BUREAU and
 *  INTERNAL evidence first, then probability × severity. Legacy
 *  (non-v2) findings are never capped. */
export function cycleCap(findings: Finding[], held: Finding[]): Finding[] {
  if (!findings.some((f) => f.v2)) return findings;
  const groups = new Map<string, Finding[]>();
  for (const f of findings) {
    const key = f.accountPermanentId ?? f.itemPermanentId;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const score = (fs: Finding[]) =>
    Math.max(...fs.map((f) => (f.v2 ? TIER_RANK[f.v2.evidenceTier] * 100 + f.v2.severityScore * (PROB_WEIGHT[f.v2.deletionProbability] ?? 0.25) * 10 : 0)));
  const ranked = [...groups.values()].sort((a, b) => score(b) - score(a));
  const keep = new Set(ranked.slice(0, V2_ITEMS_PER_LETTER).flat().map((f) => f.id));
  for (const f of findings) if (!keep.has(f.id)) held.push(f);
  return findings.filter((f) => keep.has(f.id));
}

