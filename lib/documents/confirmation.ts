/**
 * Confirmation cards — Master Prompt Part III §7, VI.4.
 *
 * One card per finding, one question at a time. Face-of-report items
 * (internal contradictions, cross-bureau conflicts, obsolescence) are
 * pre-marked ready — they need no answer and are disputable on the
 * record alone. Knowledge-dependent items wait for the consumer's
 * answer. "Not sure" holds the item out of every document. Every
 * answer is saved as it is given, with a timestamp, and changing an
 * answer later regenerates every document that used it (documents are
 * always generated from the current set, never from a stale copy).
 *
 * Exception to the face-of-report rule: a finding whose recipient is
 * the collector is never pre-marked ready. The FDCPA applies only to
 * a debt collector collecting a consumer debt (fdcpa-1692c), and the
 * audit data does not carry the consumer/commercial distinction, so
 * the consumer must confirm it first. The finding stays
 * face-of-report confirmed; only the collector letter is gated.
 *
 * Identity theft branch: answering "no" to "Is this account yours?"
 * opens the §7 identity-theft questions. Nothing is labelled fraud on
 * the tap alone, and no block request is drafted until the four
 * § 1681c-2 elements are in hand (test 16 regression).
 */

import { createHash } from "crypto";
import type { AuditRun, Finding, FindingClass } from "@/lib/audit/types";
import { goalImpactScore } from "@/lib/audit/deliverables";
import type { DisclosureLead } from "@/lib/freeze/types";
import type {
  ConfirmationAnswer,
  ConfirmationCard,
  ConfirmationQuestion,
  ConfirmationSet,
  IdentityTheftAnswers,
} from "./types";

const SEVERITY_ORDER: Record<string, number> = { Critical: 0, High: 1, Moderate: 2, Low: 3 };

function cardId(finding: Finding): string {
  return `CC-${finding.id}`;
}

/**
 * §7 question for a specialty-agency disclosure lead (F-S4-09).
 * The lead is confirmed or contradicted by the consumer like any
 * other lead: an unknown account or unrecognized inquiry is
 * disputable when the consumer says it is not theirs.
 */
const DISCLOSURE_LEAD_QUESTIONS: Record<
  DisclosureLead["kind"],
  { question: string; disputesIf: "yes" | "no" }
> = {
  "unknown-account": { question: "Is this account yours?", disputesIf: "no" },
  "fraudulent-inquiry": { question: "Did you apply with this company?", disputesIf: "no" },
  "unrecognized-address": { question: "Is this your address?", disputesIf: "no" },
  "incorrect-personal-information": { question: "Is this information correct?", disputesIf: "no" },
  "identity-verification-discrepancy": { question: "Is this identity information yours?", disputesIf: "no" },
  "unrecognized-banking-relationship": { question: "Is this banking relationship yours?", disputesIf: "no" },
  "suspicious-rental-information": { question: "Is this rental information yours?", disputesIf: "no" },
  "potential-identity-theft-indicator": { question: "Does this indicate identity theft?", disputesIf: "yes" },
};

/** One §7 card per disclosure lead on the run (F-S4-09). Not
 *  bureau-reported: no bureau is invented for it. */
function disclosureLeadCard(lead: DisclosureLead): ConfirmationCard {
  const { question, disputesIf } = DISCLOSURE_LEAD_QUESTIONS[lead.kind];
  return {
    id: `CC-${lead.id}`,
    findingId: lead.id,
    itemPermanentId: lead.id,
    accountPermanentId: null,
    bureau: null,
    kind: "disclosure_lead",
    defect: lead.detail,
    question,
    disputesIf,
    faceOfReport: false,
    answer: null,
    answeredAt: null,
    evidencePrompt: "The disclosure from the agency, and any records showing whether this item is yours.",
    identityTheftBranch: false,
    identityTheft: null,
    pickOptions: null,
    pickedValue: null,
    questions: [
      {
        id: "q-primary",
        question,
        disputesIf,
        blocksDisputeIf: null,
        answer: null,
        answeredAt: null,
        evidencePrompt: "The disclosure from the agency, and any records showing whether this item is yours.",
      },
    ],
  };
}

function questionFor(finding: Finding): { question: string; disputesIf: "yes" | "no" | "ready"; evidencePrompt: string } {
  // Collector recipient first (before any field-pattern branch): the
  // FDCPA applies only to a debt collector collecting a consumer debt
  // (see fdcpa-1692c: "First confirm the recipient is a debt
  // collector and the debt is a consumer debt"), and the audit data
  // does not carry the consumer/commercial distinction — accountType
  // and portfolioType are free text with no enumerated values. So
  // the consumer must confirm it before any collector letter is
  // drafted. disputesIf "yes": only a confirmed consumer debt goes
  // to the collector.
  if (finding.recipient === "Collector") {
    return {
      question: "Is this a consumer debt being collected by a debt collector?",
      disputesIf: "yes",
      evidencePrompt: "The validation notice from the collector, or your records showing this is a personal debt (not a business debt) being collected by a third-party collector.",
    };
  }
  const field = finding.fieldName;
  const creditor = finding.exhibit.split(" — ")[1] ?? "this account";
  if (finding.section === "6.5" || field === "inquiry") {
    return {
      question: "Did you apply with this company?",
      disputesIf: "no",
      evidencePrompt: "Your application records, or the company's letters about this inquiry.",
    };
  }
  if (/late/i.test(field) || /late/i.test(finding.detail) || finding.section === "6.2" && /late/i.test(finding.reportedValue)) {
    return {
      question: "Was this payment late?",
      disputesIf: "no",
      evidencePrompt: "Your payment records or bank statements showing when you paid this account.",
    };
  }
  // S3-03: a balance finding must be asked whether the balance is
  // accurate — not only whether it has been paid, settled, or
  // discharged. Balance, past-due, high-credit, limit, and payment-
  // amount fields are terms-of-credit facts; the consumer confirms
  // the reported figure itself.
  if (/balance|past_due|high_?credit|credit_?limit|scheduled_?payment|payment_?amount/i.test(field)) {
    return {
      question: "Is the balance accurate?",
      disputesIf: "no",
      evidencePrompt: "Your account statements or payment records showing the correct balance for this account.",
    };
  }
  if (/balance|past_due|charge.?off|collection|discharg/i.test(field) || /paid|settled|discharged/i.test(finding.detail)) {
    return {
      question: "Has this been paid, settled, or discharged?",
      disputesIf: "yes",
      evidencePrompt: "Your payoff letter, settlement letter, or payment records for this account.",
    };
  }
  if (finding.accountPermanentId === null) {
    return {
      question: `Which is the correct ${field.replace(/_/g, " ")}?`,
      disputesIf: "yes",
      evidencePrompt: "Your government-issued photo ID and a current proof of address.",
    };
  }
  void creditor;
  return {
    question: "Is this account yours?",
    disputesIf: "no",
    evidencePrompt: "Your account statements or the original agreement for this account.",
  };
}

function kindFor(finding: Finding): ConfirmationCard["kind"] {
  if (finding.accountPermanentId === null) return "personal_info";
  if (finding.section === "6.5") return "inquiry";
  if (finding.section === "6.6") return "public_record";
  return "account";
}

/** The §7 per-item question set (S3-03). For an account or public-
 *  record item the spec names eight questions; the defect-relevant
 *  (primary) question comes first and the other seven follow in §7
 *  order. "Did you open it?" is distinct from "Is this account
 *  yours?"; "Is the balance accurate?" is asked on every account
 *  item, not only on balance findings. "Previously disputed?",
 *  "Response received?", and "Documents available?" are
 *  informational — they never hold an item on their own. The
 *  primary entry mirrors the card's top-level question/disputesIf
 *  and carries the blocking answer (the answer that shows the
 *  reported value is right after all); supplementary entries never
 *  block, except through the not-mine override in
 *  cardIsDisputable. Inquiry, collector-gate, and personal-
 *  information cards carry only their primary question — their §7
 *  set is the single question the spec names for them. */
function questionsFor(finding: Finding, primary: { question: string; disputesIf: "yes" | "no" | "ready"; evidencePrompt: string }): ConfirmationQuestion[] {
  const primaryEntry: ConfirmationQuestion = {
    id: "q-primary",
    question: primary.question,
    disputesIf: primary.disputesIf === "ready" ? "yes" : primary.disputesIf,
    blocksDisputeIf: primary.disputesIf === "ready" ? null : primary.disputesIf === "yes" ? "no" : "yes",
    answer: null,
    answeredAt: null,
    evidencePrompt: primary.evidencePrompt,
  };
  const kind = kindFor(finding);
  if (kind !== "account" && kind !== "public_record") return [primaryEntry];
  if (finding.recipient === "Collector") return [primaryEntry];
  const rest: { question: string; disputesIf: "yes" | "no"; evidencePrompt: string }[] = [
    { question: "Is this account yours?", disputesIf: "no", evidencePrompt: "Your account statements or the original agreement for this account." },
    { question: "Did you open it?", disputesIf: "no", evidencePrompt: "Your application records or the original agreement for this account." },
    { question: "Is the balance accurate?", disputesIf: "no", evidencePrompt: "Your account statements or payment records showing the correct balance for this account." },
    { question: "Were the reported late payments late?", disputesIf: "no", evidencePrompt: "Your payment records or bank statements showing when you paid this account." },
    { question: "Has it been paid, settled, or discharged?", disputesIf: "yes", evidencePrompt: "Your payoff letter, settlement letter, or payment records for this account." },
    { question: "Previously disputed?", disputesIf: "yes", evidencePrompt: "Your earlier dispute letter and any response you received." },
    { question: "Response received?", disputesIf: "yes", evidencePrompt: "The written response to your earlier dispute, if you received one." },
    { question: "Documents available?", disputesIf: "yes", evidencePrompt: "The statements, payoff or settlement letters, or payment records that support this dispute." },
  ];
  const seen = new Set([primary.question]);
  const out: ConfirmationQuestion[] = [primaryEntry];
  let n = 1;
  for (const q of rest) {
    if (seen.has(q.question)) continue;
    seen.add(q.question);
    out.push({ id: `q-${n}`, question: q.question, disputesIf: q.disputesIf, blocksDisputeIf: null, answer: null, answeredAt: null, evidencePrompt: q.evidencePrompt });
    n += 1;
  }
  return out;
}

/** Build one confirmation card per finding in the audit run. */
export function buildConfirmationCards(run: AuditRun, consumerId: string, goalCategory?: string | null): ConfirmationSet {
  const sorted = [...run.findings].sort((a, b) => {
    // S3-02 (VI.4): order by impact on the consumer's stated goal,
    // then by severity — the same goal-impact score §14 F uses
    // (S2-23). With no goal, the score is severity alone, so the
    // order is unchanged from before.
    const goal = goalImpactScore(a, goalCategory ?? null) - goalImpactScore(b, goalCategory ?? null);
    if (goal !== 0) return goal;
    const sev = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (sev !== 0) return sev;
    // Face-of-report items first within a severity: they are ready now.
    return Number(b.faceOfReport) - Number(a.faceOfReport);
  });
  const cards: ConfirmationCard[] = sorted.map((finding) => {
    const q = questionFor(finding);
    // A collector letter needs the consumer-debt confirmation even
    // though the defect is visible on the face of the report: the
    // FDCPA gate (fdcpa-1692c) is about the debt and the recipient,
    // not about whether the reporting error is provable. A Collector
    // card is therefore never pre-marked ready — it always waits for
    // the consumer's "yes". The finding itself stays face-of-report
    // confirmed; only the collector LETTER is gated. (The card's
    // faceOfReport must be false here: answerCard drops every answer
    // except "not_sure" on a face-of-report card, so a true value
    // would leave the card "ready" and make the gate a no-op.)
    const collectorGate = finding.recipient === "Collector";
    // P0-7 / C-M4: an "Unsupported allegation" finding is never
    // pre-marked ready, however visible it is on the face of the
    // report. The consumer could not support it with evidence, so
    // it waits like any other unconfirmed item — and
    // cardIsDisputable (with the finding's class) still refuses it
    // even if the consumer answers. The "never alleged" guarantee
    // is enforced by code, not by nothing ever marking an item
    // unsupported.
    const unsupported = finding.class === "Unsupported allegation";
    const readyOnRecord = finding.faceOfReport && !collectorGate && !unsupported;
    // Face-of-report items need no question at all (VI.4): they sit
    // in the collapsed "Ready — no answer needed" section.
    const question = readyOnRecord
      ? "No answer needed — this is visible on the report itself."
      : q.question;
    const disputesIf = readyOnRecord ? ("ready" as const) : q.disputesIf;
    const { evidencePrompt } = q;
    const kind = kindFor(finding);
    let pickOptions: string[] | null = null;
    if (kind === "personal_info") {
      const type = finding.itemPermanentId.slice(0, 2);
      const values = run.items
        .filter((i) => i.bureau === finding.bureau && i.itemType === type)
        .map((i) => i.reportedValue)
        .filter((v) => v !== "Not reported");
      pickOptions = [...new Set(values.length > 0 ? values : [finding.reportedValue])];
    }
    return {
      id: cardId(finding),
      findingId: finding.id,
      itemPermanentId: finding.itemPermanentId,
      accountPermanentId: finding.accountPermanentId,
      bureau: finding.bureau,
      kind,
      defect: finding.detail,
      question,
      disputesIf,
      faceOfReport: readyOnRecord,
      // Face-of-report items are pre-marked ready (VI.4) — except
      // collector-gated cards, which wait for the consumer's answer.
      answer: readyOnRecord ? "ready" : null,
      answeredAt: readyOnRecord ? new Date().toISOString() : null,
      evidencePrompt,
      identityTheftBranch: false,
      identityTheft: null,
      pickOptions,
      pickedValue: null,
      // The full §7 set for this item (S3-03). Built from the
      // defect-relevant question even when the card is pre-marked
      // ready — the set is available to answer, none of it is
      // required for a face-of-report item.
      questions: questionsFor(finding, q),
    };
  });
  // F-S4-09: disclosure leads pass through §7 confirmation like any
  // other lead — one card per lead stored on the run, after the
  // finding cards. Drafting still works from findings only, so a
  // confirmed lead never drafts a document by itself; its confirmed
  // state is recorded on the lead (see answerConfirmation).
  const leadIds = new Set(cards.map((c) => c.findingId));
  for (const lead of run.disclosureLeads ?? []) {
    if (!leadIds.has(lead.id)) cards.push(disclosureLeadCard(lead));
  }
  const now = new Date().toISOString();
  return {
    id: `confirm-${createHash("sha256").update(`${run.id}:${now}`).digest("hex").slice(0, 12)}`,
    auditRunId: run.id,
    consumerId,
    cards,
    createdAt: now,
    updatedAt: now,
  };
}

/** Save one answer as it is given (VI.4: "Save on every tap").
 *  With `opts.questionId`, the answer goes to that question inside
 *  the card's §7 set (S3-03) and the primary answer is untouched;
 *  without it, the answer goes to the card's primary question (and
 *  is mirrored onto questions[0] so the set stays consistent). */
export function answerCard(
  set: ConfirmationSet,
  cardIdValue: string,
  answer: Exclude<ConfirmationAnswer, "ready">,
  opts?: { pickedValue?: string; identityTheft?: Partial<IdentityTheftAnswers>; questionId?: string },
): ConfirmationSet {
  const now = new Date().toISOString();
  const cards = set.cards.map((card) => {
    if (card.id !== cardIdValue) return card;
    // --- A supplementary §7 question (S3-03). The set is
    // available on every account/public-record card, including a
    // face-of-report card (none of it is required there).
    if (opts?.questionId) {
      const list = card.questions ?? [];
      const qi = list.findIndex((qq) => qq.id === opts.questionId);
      if (qi === -1) throw new Error(`Card ${cardIdValue} has no question ${opts.questionId}.`);
      const answered = list[qi];
      const questions = list.map((qq, i) =>
        i === qi ? { ...qq, answer, answeredAt: now } : qq,
      );
      // "This isn't mine" via a supplementary question opens the
      // §7 identity-theft questions, exactly as the primary "Is
      // this account yours?" = "no" does (VI.4).
      const result: ConfirmationCard = { ...card, questions };
      if ((answered.question === "Is this account yours?" || answered.question === "Did you open it?") && answer === "no") {
        result.identityTheftBranch = true;
        result.identityTheft = {
          ftcReport: opts?.identityTheft?.ftcReport ?? result.identityTheft?.ftcReport ?? false,
          policeReport: opts?.identityTheft?.policeReport ?? result.identityTheft?.policeReport ?? false,
          proofOfIdentity: opts?.identityTheft?.proofOfIdentity ?? result.identityTheft?.proofOfIdentity ?? false,
          statementNotMine: opts?.identityTheft?.statementNotMine ?? result.identityTheft?.statementNotMine ?? false,
        };
      }
      if (opts?.identityTheft && result.identityTheft) {
        result.identityTheft = { ...result.identityTheft, ...opts.identityTheft };
      }
      return result;
    }
    if (card.faceOfReport) {
      // A face-of-report item is ready on the record alone; the
      // consumer cannot un-ready it by answering. The answer is
      // recorded as a note only when it is "not_sure" — which holds
      // the item out of every document.
      if (answer !== "not_sure") return card;
      const questions = (card.questions ?? []).map((qq, i) =>
        i === 0 ? { ...qq, answer: "not_sure" as const, answeredAt: now } : qq,
      );
      return { ...card, answer: "not_sure" as const, answeredAt: now, questions };
    }
    const updated: ConfirmationCard = {
      ...card,
      answer,
      answeredAt: now,
      questions: (card.questions ?? []).map((qq, i) =>
        i === 0 ? { ...qq, answer, answeredAt: now } : qq,
      ),
    };
    if (card.kind === "personal_info") {
      if (answer === "yes" && !opts?.pickedValue) {
        throw new Error("A personal-information card needs the consumer's pick of the correct value.");
      }
      updated.pickedValue = opts?.pickedValue ?? null;
    }
    // Identity-theft branch: "This isn't mine" opens the §7
    // identity-theft questions (VI.4). Nothing is labelled fraud on
    // the tap alone.
    if (card.question === "Is this account yours?" && answer === "no") {
      updated.identityTheftBranch = true;
      updated.identityTheft = {
        ftcReport: opts?.identityTheft?.ftcReport ?? false,
        policeReport: opts?.identityTheft?.policeReport ?? false,
        proofOfIdentity: opts?.identityTheft?.proofOfIdentity ?? false,
        statementNotMine: opts?.identityTheft?.statementNotMine ?? false,
      };
    } else if (card.question === "Is this account yours?" && answer !== "no") {
      updated.identityTheftBranch = false;
      updated.identityTheft = null;
    }
    if (opts?.identityTheft && updated.identityTheft) {
      updated.identityTheft = { ...updated.identityTheft, ...opts.identityTheft };
    }
    return updated;
  });
  return { ...set, cards, updatedAt: new Date().toISOString() };
}

/** Is this card's finding disputable now? Face-of-report items are
 *  disputable on the record alone; knowledge items only when the
 *  consumer's answer confirms the defect. "Not sure" — on the
 *  primary question or on any supplementary §7 question — and
 *  unanswered items are held out of every document (test 26,
 *  test 5). A supplementary "this isn't mine" / "I did not open
 *  it" makes the item disputable as not-mine even when the primary
 *  answer alone would not confirm it. Identity-theft question cards
 *  (F-S4-14) are never disputable: they record answers, they do not
 *  themselves generate a dispute.
 *
 *  P0-7 / C-M4: `findingClass` is the finding's §6.9 class, passed
 *  by callers that have the audit run (reviewSet, drafting). A
 *  finding classed "Unsupported allegation" is NEVER disputable —
 *  the §7 record shows the consumer could not support it with
 *  evidence, so it is recorded as unsupported and never alleged.
 *  Callers without the run pass nothing and keep the previous
 *  behaviour; drafting and the quality gate both enforce the class
 *  themselves, so the guarantee does not rest on any one caller. */
export function cardIsDisputable(card: ConfirmationCard, findingClass?: FindingClass): boolean {
  if (findingClass === "Unsupported allegation") return false;
  if (card.kind === "identity_theft") return false;
  if (card.answer === "not_sure" || card.answer === null) return false;
  const questions = card.questions ?? [];
  // "Not sure" anywhere in the §7 set holds the item.
  if (questions.some((q) => q.answer === "not_sure")) return false;
  if (card.faceOfReport && card.answer === "ready") return true;
  if (card.kind === "personal_info") return card.answer === "yes" && card.pickedValue !== null;
  // Not-mine via a supplementary question (S3-03): the consumer
  // says the account is not theirs, or they did not open it — the
  // item is disputable as not-mine. Checked before the primary
  // blocking answer: an account the consumer did not open is
  // disputable even when the primary answer would otherwise show
  // the reported value is right.
  if (questions.some((q) => (q.question === "Is this account yours?" || q.question === "Did you open it?") && q.answer === "no")) return true;
  // The primary question's blocking answer shows the reported
  // value is right after all (e.g. "Is the balance accurate?" =
  // "yes" on a balance finding).
  const primaryQ = questions[0];
  if (primaryQ && primaryQ.blocksDisputeIf !== null && primaryQ.answer === primaryQ.blocksDisputeIf) return false;
  return card.answer === card.disputesIf;
}

/** Count the accounts in an audit run with no findings at all —
 *  the "Looks accurate" group (VI.3, test 25). */
export function looksAccurateCount(run: AuditRun): number {
  // Accounts are counted as the consumer sees them — one per
  // creditor + last four, not one per bureau record. A three-bureau
  // account with no finding on any bureau is one accurate account,
  // not three.
  const withFindings = new Set(
    run.findings
      .map((f) => {
        const account = run.accounts.find((a) => a.permanentId === f.accountPermanentId);
        return account ? `${account.creditor.toLowerCase()}|${account.accountLastFour}` : null;
      })
      .filter((id): id is string => id !== null),
  );
  const accounts = new Set(run.accounts.map((a) => `${a.creditor.toLowerCase()}|${a.accountLastFour}`));
  let n = 0;
  for (const id of accounts) if (!withFindings.has(id)) n += 1;
  return n;
}

/** The §6.9 class of a card's finding, when the run is supplied —
 *  the class cardIsDisputable needs for the C-M4 Unsupported guard. */
function findingClassOf(run: AuditRun | undefined): (card: ConfirmationCard) => FindingClass | undefined {
  const byFinding = new Map((run?.findings ?? []).map((f) => [f.id, f.class]));
  return (card: ConfirmationCard) => byFinding.get(card.findingId);
}

/** Review screen (VI.4): what will be disputed, what is held, what
 *  looks accurate. "Looks accurate" is the count of accounts in the
 *  audit run with no findings (test 25); without the run it is 0
 *  and only the disputed/held split is reported. */
export function reviewSet(set: ConfirmationSet, run?: AuditRun): {
  ready: ConfirmationCard[];
  held: ConfirmationCard[];
  looksAccurate: number;
  progress: { answered: number; total: number };
} {
  const findingClassOfCard = findingClassOf(run);
  const ready = set.cards.filter((c) => cardIsDisputable(c, findingClassOfCard(c)));
  const held = set.cards.filter((c) => !cardIsDisputable(c, findingClassOfCard(c)));
  const answered = set.cards.filter((c) => c.answer !== null).length;
  return { ready, held, looksAccurate: run ? looksAccurateCount(run) : 0, progress: { answered, total: set.cards.length } };
}

/** §7 answers, translated back into audit inputs (P0-7 / C-M2).
 *  The audit runs before §7, so these are the only way the §7
 *  record reaches the engine — the documents page sends them to
 *  the audit route's re-classification step before drafting:
 *  - "Documents available?" = "no" on an item's §7 set means the
 *    consumer could not support the allegation with evidence →
 *    unsupportedItemIds (the finding classifies "Unsupported
 *    allegation" and can never be drafted, C-M4).
 *  - "Documents available?" = "yes" means documentary proof is
 *    in hand for a furnisher-originated error →
 *    documentaryProofItemIds (the §9 CRA+Furnisher route).
 *  - An identity-theft branch whose four § 1681c-2 elements are
 *    all in hand (FTC report, police report, proof of identity,
 *    consumer's statement) → blockReadyItemIds (the Block remedy).
 *  Nothing is inferred from an unanswered question: only a
 *  recorded answer moves an item. */
export function deriveAuditInputsFromSet(set: ConfirmationSet): {
  unsupportedItemIds: string[];
  documentaryProofItemIds: string[];
  blockReadyItemIds: string[];
} {
  const unsupported = new Set<string>();
  const proof = new Set<string>();
  const blockReady = new Set<string>();
  for (const card of set.cards) {
    const docsAvailable = (card.questions ?? []).find((q) => q.question === "Documents available?");
    if (docsAvailable?.answer === "no") unsupported.add(card.itemPermanentId);
    if (docsAvailable?.answer === "yes") proof.add(card.itemPermanentId);
    const theft = card.identityTheft;
    if (
      card.identityTheftBranch &&
      theft !== null &&
      theft.ftcReport &&
      theft.policeReport &&
      theft.proofOfIdentity &&
      theft.statementNotMine
    ) {
      blockReady.add(card.itemPermanentId);
    }
  }
  return {
    unsupportedItemIds: [...unsupported],
    documentaryProofItemIds: [...proof],
    blockReadyItemIds: [...blockReady],
  };
}
