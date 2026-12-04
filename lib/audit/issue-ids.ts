/**
 * M2 / XB permanent IDs — Master Prompt Part III §5 (S2-04).
 *
 * M2 items are Metro 2® / data-integrity issues; XB items are
 * cross-bureau discrepancies. Before this tier they existed only as
 * tags on findings and as comparison tables — no M2-## or XB-## item
 * was ever minted, despite §5 requiring a permanent ID for each.
 *
 * Minting rule: after classification and comparison, one M2 item is
 * minted per distinct data-integrity finding (one per finding id,
 * in deterministic order), and one XB item per non-permissible
 * §6.8 comparison row. The IDs are sequential (M2-0001…, XB-0001…)
 * in a fixed order — findings sorted by id, comparison rows in
 * table/row order — so the same run always mints the same IDs and
 * adding a report never renumbers an existing one: numbering is
 * per-run and deterministic, and the underlying finding/comparison
 * row is named on the item, so an ID always resolves to the same
 * issue. Items are ExtractedItems (itemType "M2" / "XB") appended
 * to the run's items; their `fieldName` names the issue they
 * describe.
 */

import type { ComparisonTable, ExtractedItem, Finding } from "./types";

export function mintIssueItems(input: {
  findings: Finding[];
  comparison: ComparisonTable[];
}): ExtractedItem[] {
  const items: ExtractedItem[] = [];
  // M2 — one per distinct data-integrity finding. A finding whose
  // tag is a §6.7 structural/temporal tag is a Metro 2® /
  // data-integrity issue; cross-bureau (§6.8) findings are XB
  // issues, minted below from the comparison rows instead, so one
  // issue never gets two IDs.
  const m2Findings = [...input.findings]
    .filter((f) => f.section !== "6.8")
    .sort((a, b) => a.id.localeCompare(b.id));
  m2Findings.forEach((f, i) => {
    items.push({
      permanentId: `M2-${String(i + 1).padStart(4, "0")}`,
      itemType: "M2",
      bureau: f.bureau,
      pageNumber: 1,
      pageKnown: false,
      fieldName: `m2_issue:${f.section}:${f.fieldName}`,
      reportedValue: `${f.id}: ${f.detail}`,
      sourceLabel: "REPORT-SHOWN",
      confirmationState: "UNCONFIRMED",
    });
  });
  // XB — one per non-permissible §6.8 comparison row.
  let xb = 0;
  for (const table of input.comparison) {
    for (const row of table.rows) {
      if (row.verdict === "permissible_difference") continue;
      xb += 1;
      items.push({
        permanentId: `XB-${String(xb).padStart(4, "0")}`,
        itemType: "XB",
        bureau: table.bureausPresent[0],
        pageNumber: 1,
        pageKnown: false,
        fieldName: `xb_discrepancy:${row.field}`,
        reportedValue: `${table.creditor}, ending ${table.accountLastFour}: ${row.field} — ${table.bureausPresent.map((b) => `${b}: ${row.values[b] ?? "Not reported"}`).join("; ")}`,
        sourceLabel: "REPORT-SHOWN",
        confirmationState: "UNCONFIRMED",
      });
    }
  }
  return items;
}
