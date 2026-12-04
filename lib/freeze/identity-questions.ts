/**
 * §7 identity-theft questions on the real confirmation checklist —
 * Master Prompt Part IV Module 10, test 16 (Tier 5, F-S4-14).
 *
 * `openIdentityProtectionMode` stores the six questions on the mode
 * itself, and the identity-protection page displays them — but a
 * question stored on the mode is not answered or recorded like other
 * §7 answers. When a mode opens, this module appends the six
 * questions as cards to the consumer's open confirmation set (or
 * creates a set for them when the consumer has no open set), so they
 * are actually answered and recorded.
 *
 * The cards are kind `identity_theft` with no bureau: the questions
 * are not bureau-reported, so no bureau is invented for them
 * (`ConfirmationCard.bureau` is null). They are never disputable
 * (`cardIsDisputable` returns false for this kind): they record
 * answers, they do not themselves generate a dispute. A "not mine"
 * answer on one of them still triggers the Track B offer (F-S4-25)
 * through the normal confirmation-answer path.
 */

import { listConfirmationSets, saveConfirmationSet } from "@/lib/documents/store";
import type { ConfirmationCard, ConfirmationSet } from "@/lib/documents/types";
import { IDENTITY_THEFT_QUESTIONS } from "./mode";
import type { IdentityProtectionMode } from "./types";

function cardForQuestion(mode: IdentityProtectionMode, question: string, index: number): ConfirmationCard {
  const findingId = `identity-theft:${mode.id}:${index}`;
  return {
    id: `CC-${findingId}`,
    findingId,
    itemPermanentId: findingId,
    accountPermanentId: null,
    // Not bureau-reported: no bureau is invented for these cards.
    bureau: null,
    kind: "identity_theft",
    defect: "Identity theft question from Identity Protection Mode — answer it so the record shows what the consumer confirms.",
    question,
    // Carries no dispute meaning for this kind: identity-theft
    // cards are never disputable (cardIsDisputable).
    disputesIf: "yes",
    faceOfReport: false,
    answer: null,
    answeredAt: null,
    evidencePrompt: "Your FTC Identity Theft Report, police report, or account records, where they apply.",
    identityTheftBranch: false,
    identityTheft: null,
    pickOptions: null,
    pickedValue: null,
    questions: [
      {
        id: "q-primary",
        question,
        disputesIf: "yes",
        blocksDisputeIf: null,
        answer: null,
        answeredAt: null,
        evidencePrompt: "Your FTC Identity Theft Report, police report, or account records, where they apply.",
      },
    ],
  };
}

/**
 * Append the mode's six §7 questions as cards to the consumer's
 * open confirmation set, creating a set when none is open.
 * Idempotent per question: a question already on the set — from any
 * mode, for this consumer — is not added twice. (Opening the mode a
 * second time creates a new mode record, so a per-mode-id check
 * alone would duplicate the cards.)
 */
export function appendIdentityTheftQuestionsToChecklist(input: {
  consumerId: string;
  mode: IdentityProtectionMode;
}): { set: ConfirmationSet; added: number } {
  const now = new Date().toISOString();
  const open = listConfirmationSets()
    .filter((s) => s.consumerId === input.consumerId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const existingQuestions = new Set(
    (open?.cards ?? []).filter((c) => c.kind === "identity_theft").map((c) => c.question),
  );
  const newCards = IDENTITY_THEFT_QUESTIONS.map((q, i) => cardForQuestion(input.mode, q, i)).filter(
    (c) => !existingQuestions.has(c.question),
  );
  if (newCards.length === 0 && open) {
    return { set: open, added: 0 };
  }
  if (open) {
    const set: ConfirmationSet = { ...open, cards: [...open.cards, ...newCards], updatedAt: now };
    saveConfirmationSet(set);
    return { set, added: newCards.length };
  }
  const set: ConfirmationSet = {
    id: `confirm-identity-theft-${input.mode.id}`,
    auditRunId: `identity-protection:${input.mode.id}`,
    consumerId: input.consumerId,
    cards: newCards,
    createdAt: now,
    updatedAt: now,
  };
  saveConfirmationSet(set);
  return { set, added: newCards.length };
}
