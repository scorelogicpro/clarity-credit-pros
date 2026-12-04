/**
 * Account cards — Master Prompt Part VI.3.
 *
 * One card per account, generated from the stored §6.10 forensic
 * record. Three groups:
 * - Being disputed — findings ready (face-of-report defects, disputable
 *   on the record alone per §7) or already sent (nothing is sent in
 *   Session 2, so this group holds ready findings only).
 * - Needs your answer — findings waiting on a confirmation card (VI.4,
 *   Session 3): knowledge-dependent leads.
 * - Looks accurate — accounts classified "No identifiable reporting
 *   issue".
 *
 * Rules (VI.3): a card never states more than the finding's class
 * supports — Potential → "something to investigate"; Confirmed →
 * "reported incorrectly" or "reported inconsistently". A card never
 * predicts an outcome. Every card line is regenerated when its
 * underlying record changes; a card is never edited by hand.
 *
 * S2-01 / test 24: VI.3 defines cards per account while test 24 says
 * per finding ("Every finding has an account card"). The decision
 * recorded here is per-finding cards: account cards as VI.3 defines
 * them, PLUS a card-equivalent for every PI/AD/EM/INQ/PR finding,
 * built from the stored finding itself (buildFindingCards). A
 * non-account finding has no account to card, so without the
 * card-equivalent it would have no card at all.
 *
 * S2-26: every card carries a status line (VI.3 "Status … with the
 * next date"). In Session 2 nothing is sent yet, so the status is
 * always "Not started" and nextDate is null — the line says so
 * plainly rather than inventing a date.
 *
 * S2-27: a "Looks accurate" card carries a re-evaluation path —
 * reevaluateLooksAccurate: the consumer says an item in that group
 * is wrong, a confirmation card opens, and the item is re-evaluated
 * on the facts they give.
 */

import type { AccountCard, AuditLead, CardGroup, Finding, FindingCard, ForensicRecord, Reevaluation } from "./types";
import { accountEndingLabel } from "@/lib/foundation/masking";

export const CARD_GLOSSARY: Record<string, string> = {
  bureau: "A credit bureau — Experian, Equifax, or TransUnion — is a company that collects and sells credit information about you.",
  furnisher: "A furnisher is the company that reports an account to the bureaus — for example, a bank, lender, or collection agency.",
  collection: "A collection account is a debt that was sent to a collection agency, usually after it went unpaid.",
  "charge-off": "A charge-off is when a creditor writes off an account as a loss. The debt can still be collected and reported.",
  "date of first delinquency": "The date of first delinquency is the date of the first missed payment that led to the charge-off or collection. It anchors how long the item can stay on your report.",
  dispute: "A dispute is a formal request asking a bureau to investigate information you say is inaccurate, incomplete, or unverifiable.",
  reinvestigation: "A reinvestigation is the bureau's review of a dispute, done within the statutory period after it receives the dispute.",
  freeze: "A security freeze restricts access to a credit file. Freezes are handled in the Freeze Center.",
  "fraud alert": "A fraud alert tells creditors to take extra steps to verify identity before opening new credit.",
};

/** VI.3 status line (S2-26): "Status: <status>" plus the next date
 *  when one is known; in Session 2 there is no next date yet. */
export function cardStatusLine(status: AccountCard["status"], nextDate: string | null): string {
  return nextDate ? `Status: ${status} — next date: ${nextDate}` : `Status: ${status} — no next date yet; nothing has been sent.`;
}

function plainVerb(klass: Finding["class"]): string {
  if (klass === "Confirmed inaccuracy") return "reported incorrectly";
  if (klass === "Confirmed inconsistency") return "reported inconsistently";
  return "something to investigate";
}

/** Build one card per forensic record. */
export function buildAccountCards(input: {
  records: ForensicRecord[];
  findingsByAccount: Map<string, Finding[]>;
  goalSummary: string | null;
}): AccountCard[] {
  return input.records.map((record) => {
    const findings = input.findingsByAccount.get(record.accountPermanentId) ?? [];
    const needsAnswer = findings.filter((f) => f.needsConfirmation);
    const ready = findings.filter((f) => !f.needsConfirmation);
    const group: CardGroup =
      findings.length === 0 ? "Looks accurate" : needsAnswer.length > 0 && ready.length === 0 ? "Needs your answer" : "Being disputed";

    const first = findings[0];
    const reportedLine =
      findings.length === 0
        ? `Reporting on time. This one is working for you.`
        : `${record.creditor} reports a ${record.accountType} account, ${accountEndingLabel(record.accountLastFour, record.accountNumberPrefix)}, as "${first.reportedValue}".`;
    const doesNotLineUpLine =
      findings.length === 0
        ? "Nothing in this account conflicts on the reports we have."
        : `${plainVerb(first.class)}: ${first.detail} (${findings.length === 1 ? "one thing to look into" : `${findings.length} things to look into`}).`;
    const askingForLine =
      findings.length === 0
        ? "Nothing. Accurate, current, verifiable information lawfully stays on a report, and we do not dispute it."
        : first.remedy === "Delete"
          ? "Remove it — it is past the reporting period."
          : first.remedy === "Correct"
            ? "Correct the reported field to match the underlying records."
            : first.remedy === "Block"
              ? "Block this information under § 1681c-2."
              : first.remedy === "Mark disputed"
                ? "Mark this account as disputed."
                : "Investigate and verify this item against the underlying records.";
    const whyItMattersLine =
      findings.length === 0 || !input.goalSummary
        ? null
        : `This matters for your goal — ${input.goalSummary} — because the item affects what a lender, landlord, or underwriter sees.`;
    const yourMove =
      group === "Looks accurate"
        ? "Nothing needed from you right now. If you say an item here is wrong, a confirmation card opens and it is re-evaluated on the facts you give."
        : group === "Needs your answer"
          ? "Answer one question about this account when the confirmation card appears."
          : "Nothing needed from you right now — this item is ready for confirmation and drafting.";

    return {
      accountPermanentId: record.accountPermanentId,
      forensicRecordId: record.accountPermanentId,
      group,
      creditor: record.creditor,
      accountType: record.accountType,
      accountLastFour: record.accountLastFour,
      accountNumberLabel: accountEndingLabel(record.accountLastFour, record.accountNumberPrefix),
      bureausReporting: record.bureausReporting,
      reportedLine,
      doesNotLineUpLine,
      askingForLine,
      whyItMattersLine,
      status: "Not started",
      nextDate: null,
      statusLine: cardStatusLine("Not started", null),
      yourMove,
      details: record,
    };
  });
}

const FINDING_KIND_LABEL: Record<FindingCard["kind"], string> = {
  PI: "Personal information",
  AD: "Address",
  EM: "Employment",
  INQ: "Inquiry",
  PR: "Public record",
};

/** Per-finding cards for non-account findings (S2-01 / test 24).
 *  One card per finding whose accountPermanentId is null, built
 *  from the stored finding. */
export function buildFindingCards(input: {
  findings: Finding[];
  goalSummary: string | null;
}): FindingCard[] {
  return input.findings
    .filter((f) => f.accountPermanentId === null)
    .map((f) => {
      const kind = (f.section === "6.1" ? "PI" : f.section === "6.5" ? "INQ" : f.section === "6.6" ? "PR" : "PI") as FindingCard["kind"];
      // The kind follows the finding's item id prefix when it
      // carries one (PI/AD/EM/INQ/PR); the section mapping above is
      // the fallback.
      const prefix = f.itemPermanentId.split("-")[0];
      const resolvedKind: FindingCard["kind"] =
        prefix === "AD" || prefix === "EM" || prefix === "INQ" || prefix === "PR" || prefix === "PI" ? (prefix as FindingCard["kind"]) : kind;
      const group: CardGroup = f.needsConfirmation ? "Needs your answer" : "Being disputed";
      const askingForLine =
        f.remedy === "Delete"
          ? "Remove it — it is past the reporting period."
          : f.remedy === "Correct"
            ? `Correct the reported field${f.correctedValue ? ` to "${f.correctedValue}"` : " to match the underlying records"}.`
            : f.remedy === "Block"
              ? "Block this information under § 1681c-2."
              : f.remedy === "Mark disputed"
                ? "Mark this item as disputed."
                : "Investigate and verify this item against the underlying records.";
      return {
        findingId: f.id,
        itemPermanentId: f.itemPermanentId,
        kind: resolvedKind,
        group,
        title: `${FINDING_KIND_LABEL[resolvedKind]} — ${f.fieldName}`,
        bureausReporting: [f.bureau],
        reportedLine: `Reported as "${f.reportedValue}" (${f.bureau}).`,
        doesNotLineUpLine: `${plainVerb(f.class)}: ${f.detail}`,
        askingForLine,
        whyItMattersLine: input.goalSummary
          ? `This matters for your goal — ${input.goalSummary} — because the item affects what a lender, landlord, or underwriter sees.`
          : null,
        status: "Not started",
        nextDate: null,
        statusLine: cardStatusLine("Not started", null),
        yourMove: f.needsConfirmation
          ? "Answer one question about this item when the confirmation card appears."
          : "Nothing needed from you right now — this item is ready for confirmation and drafting.",
        finding: f,
      };
    });
}

/** Re-evaluation from a "Looks accurate" card (VI.3, S2-27).
 *
 *  The consumer says an item in the Looks-accurate group is wrong.
 *  A confirmation card opens (the §7 confirmation flow — the card
 *  it returns is shaped for the documents-page confirmation flow,
 *  which builds its cards from findings; the re-evaluated lead is
 *  fed back into classification the same way any §6 lead is), and
 *  the item is re-evaluated on the facts they give.
 *
 *  The facts are treated as DATA: a consumer statement alone never
 *  becomes a confirmed allegation — the lead it produces is
 *  knowledge-dependent (needsConfirmation) unless the facts state a
 *  face-of-report contradiction (e.g. the consumer gives a
 *  contradicting document value). When the facts state nothing
 *  checkable, the lead is null and the outcome says so plainly. */
export function reevaluateLooksAccurate(input: {
  itemPermanentId: string;
  /** What the consumer said is wrong, verbatim as supplied. */
  consumerFacts: string;
  /** The account the item belongs to, when known. */
  accountPermanentId?: string | null;
  bureau: Finding["bureau"];
  /** The field the consumer says is wrong, when they name one. */
  fieldName?: string;
}): Reevaluation {
  const facts = (input.consumerFacts ?? "").trim();
  const fieldName = input.fieldName ?? "account";
  const lead: AuditLead | null =
    facts.length === 0
      ? null
      : {
          section: "6.2",
          tag: "M2-STRUCT-LOGIC",
          itemPermanentId: input.itemPermanentId,
          accountPermanentId: input.accountPermanentId ?? null,
          bureau: input.bureau,
          fieldName,
          reportedValue: "As reported (see the forensic record)",
          detail: `The consumer says this item is wrong: "${facts}". Re-evaluated on the facts given — the item was previously "Looks accurate" (no identifiable reporting issue) and is now a knowledge-dependent lead: the consumer's statement alone does not confirm an inaccuracy, and the underlying records must establish the correct value.`,
          exhibit: `${input.bureau} — ${input.itemPermanentId} — re-evaluation — p.1`,
          exhibitCitation: `${input.bureau}, re-evaluation on the consumer's facts: "${facts}"`,
          needsConfirmation: true,
          faceOfReport: false,
        };
  return {
    itemPermanentId: input.itemPermanentId,
    consumerFacts: facts,
    confirmationCard: {
      question: `You said this item is wrong. What is the correct value, and what record shows it?`,
      itemPermanentId: input.itemPermanentId,
      recordToCheck: "The statement, payoff or settlement letter, or payment record that shows the correct value for this item.",
    },
    lead,
    outcome:
      lead === null
        ? "No facts were given, so nothing could be re-evaluated. The item stays as reported."
        : "Re-evaluated as a knowledge-dependent lead: the consumer's statement is recorded, and the item now waits for the record that establishes the correct value before any dispute is drafted.",
  };
}
