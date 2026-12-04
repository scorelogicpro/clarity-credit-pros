/**
 * Onboarding wizard — step playbook and static step-correct fallbacks.
 *
 * Master Prompt Part II (II.1–II.5), VI.1, VI.2.
 *
 * One model call per step, server-side, using the II.4 runtime prompt and
 * the II.5 schema. Anthropic is NOT_CONFIGURED in Session 1 (no key on
 * file), so `renderStep` in model.ts uses these static fallbacks — the
 * exact behaviour II.2 requires when a model call fails, is unconfigured,
 * or exceeds thirty seconds (II.2's eight seconds raised by michael 2026-11-18). The wizard never dead-ends.
 *
 * Fallback rules, enforced by tests:
 * - message is 90–170 words, 2–3 paragraphs, first paragraph < 450 chars.
 * - The message itself asks NO question; the step's one question is
 *   `next_question` (the playbook question for the step) — except the
 *   documents step, which asks no question at all (owner instruction
 *   2026-11-20: the documents-readiness question was removed; the
 *   license and bill boxes on the step are the whole action, and
 *   "Got it" advances with nothing selected).
 * - No guarantee, no point estimate, no success rate, no promise of a
 *   deletion or score change. The process step states the honesty line
 *   ("no one can honestly promise a specific deletion or score") as a
 *   negation — it promises nothing.
 * - 6th–8th grade reading level, short sentences, second person.
 * - `minutes_remaining`: welcome 4, goals 3, documents 3, process 2,
 *   portal 1, timeline 1, complete 0 (II.5).
 */

export const STEP_ORDER = [
  "welcome",
  "goals",
  "documents",
  "process",
  "portal",
  "timeline",
  "complete",
] as const;

export type StepId = (typeof STEP_ORDER)[number];

export type InputType = "single_select" | "multi_select" | "text" | "none";

export interface StepDefinition {
  id: StepId;
  headline: string;
  /** Static step-correct fallback message (II.2). 90–170 words. */
  message: string;
  /** First paragraph rewritten for the ear: contractions, no symbols, no
   *  citations, numbers spelled out. Under 450 characters. */
  avatarScript: string;
  keyPoints: string[];
  nextQuestion: string;
  inputType: InputType;
  quickReplies: string[];
  inputPlaceholder: string;
  actionItems: string[];
  encouragement: string;
  ctaLabel: string;
  minutesRemaining: number;
}

/** Portal features the wizard may describe — II.3, and nothing else. */
export const PORTAL_FEATURES = [
  "Documents — secure upload for ID, proof of address, credit reports and any mail received",
  "Reports & Audit — your three-bureau audit, every account compared side by side and explained in plain language",
  "Disputes — each letter prepared in your name, ready for your review and signature on one screen",
  "Tracking — every dispute, who it went to, the date it was delivered and its current status",
  "Deadline Clock — the legal response deadline counting down for each open dispute",
  "Freeze Center — security freezes at specialty consumer reporting agencies, each one tracked until it is confirmed",
  "Messages — direct line to the case team, with full history",
] as const;

export const STEP_DEFINITIONS: Record<StepId, StepDefinition> = {
  welcome: {
    id: "welcome",
    headline: "Your credit, enforced the right way",
    message:
      "Credit enforcement means this: every item on your credit report must be accurate, complete, and verifiable. Federal law, the Fair Credit Reporting Act, gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.\n\nSetup takes about four minutes and has seven short steps. Your answers shape your plan, so the items that matter most to your goal are worked first. You can skip any step and come back to it later. Nothing here is final until you have reviewed it, and nothing is sent anywhere without your say-so.",
    avatarScript:
      "Credit enforcement means this: every item on your credit report must be accurate, complete, and verifiable. Federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.",
    keyPoints: [
      "Every item must be accurate and verifiable",
      "You have the right to dispute what is not",
      "Setup takes about four minutes",
    ],
    nextQuestion: "What is the main thing better credit does for you?",
    inputType: "single_select",
    quickReplies: ["Buy a home", "Get a car", "Lower my rates", "Rent a place", "Business funding", "Fix errors"],
    inputPlaceholder: "",
    actionItems: [],
    encouragement: "You already did the hardest part by starting.",
    ctaLabel: "Start my plan",
    minutesRemaining: 4,
  },
  goals: {
    id: "goals",
    headline: "Your goal sets the order of work",
    message:
      "Your goal decides what we look at first. A lender checks payment history and balances when you apply for a home loan. A landlord checks collections and late payments on a rental screening report. The same report matters in different ways, so we order your plan by impact on your goal.\n\nThat order is honest about one thing. Results depend on what is actually on your reports and how the companies respond. Some items are reported correctly, and accurate information can lawfully stay on a report. We work the items that cannot meet the legal standard, starting with the ones that hurt your goal most.",
    avatarScript:
      "Your goal decides what we look at first. A lender checks payment history and balances when you apply for a home loan. A landlord checks collections and late payments on a rental screening report. We order your plan by impact on your goal.",
    keyPoints: [
      "Your plan is ordered by impact on your goal",
      "Results depend on what the reports show",
      "Accurate items can lawfully stay on a report",
    ],
    nextQuestion: "When do you need this by?",
    inputType: "single_select",
    // Spec deviation, owner instruction 2026-11-19: the II.4 prompt lists
    // five timeline quick replies; "Under 30 days" was removed from this
    // step entirely, so the step offers only the four remaining replies.
    quickReplies: ["1 to 3 months", "3 to 6 months", "6 to 12 months", "No deadline"],
    inputPlaceholder: "",
    actionItems: [],
    encouragement: "A clear goal makes the plan sharper.",
    ctaLabel: "Lock in my goal",
    minutesRemaining: 3,
  },
  documents: {
    id: "documents",
    headline: "Your reports, license, and a bill open your file",
    message:
      "Three things open your file here. Upload your credit reports first — one merged file with all three bureaus, or one file per bureau — and one report is enough to start. Then upload a photo of your driver’s license, because the bureaus need proof of identity before they process a dispute, and a utility bill dated within 60 days, because the bureaus match it to your file and mail results to that address.\n\nKeep every letter from a bureau, creditor, or collector, and upload it the day it arrives. That mail starts and proves legal deadlines. Uploads go through the secure Documents area only, never typed into this chat. A photo from your phone works for the license and the bill, and you can replace either one later from the Documents page.",
    avatarScript:
      "Three things open your file here. Upload your credit reports first — one merged file, or one per bureau — then a photo of your driver’s license, and a utility bill dated within sixty days. One report is enough to start.",
    keyPoints: [
      "Your reports upload here — one file, or one per bureau",
      "Your license and a utility bill go here",
      "One report is enough to start",
    ],
    // Spec deviation, owner instruction 2026-11-20: the II.4 prompt
    // used to ask which documents the customer had ready, with five
    // quick replies on this step. The question is not relevant
    // anymore — the upload boxes sit directly under this message,
    // so the step asks nothing: nextQuestion "", inputType "none",
    // quickReplies []. The report upload box itself was removed
    // 2026-11-19 (reports were home-page-only) and restored
    // 2026-11-20 per owner instruction. The "Got it" CTA still
    // advances the step with no answer selected (the wizard page
    // renders it for a no-question documents step; the step route
    // already accepts an empty answer).
    nextQuestion: "",
    inputType: "none",
    quickReplies: [],
    inputPlaceholder: "",
    // action_items (chain fix round 2): the step's whole action IS
    // the three uploads, so the playbook expects exactly those
    // three — the old exact-0 contradicted the prompt's own OUTPUT
    // schema ("0 to 3 items... Empty array when the step requires
    // nothing": this step requires the uploads) and the model kept
    // returning the three upload actions, failing II.5 validation
    // live on every documents render. The wizard page renders
    // action_items only on the complete step, so this changes no
    // documents-step UI — it aligns the contract with the step.
    actionItems: ["Upload your credit reports", "Upload a photo of your license", "Upload a utility bill dated within 60 days"],
    encouragement: "Getting the papers in today saves weeks later.",
    ctaLabel: "Next",
    minutesRemaining: 3,
  },
  process: {
    id: "process",
    headline: "What happens next, step by step",
    message:
      "Here is the process, in order. First, we audit: each account is checked for inaccurate, incomplete, outdated, or unverifiable reporting. Next, you confirm: a few quick tap questions, so nothing is disputed that you have not confirmed. Then we dispute, in writing and in your own name, to the bureaus and, where it helps, directly to the company reporting the account.\n\nThe bureau must investigate and respond, generally within 30 days. When a response is late, unsupported, or simply repeats the error, the file moves up: a demand for how the item was verified, a direct dispute, a CFPB complaint, and referral to a consumer attorney where the facts support it. Accurate, current, verifiable information can lawfully stay on a report, and no one can honestly promise a specific deletion or score.",
    avatarScript:
      "Here is the process, in order. First, we audit each account. Next, you confirm the facts with a few quick questions. Then we dispute in writing, in your own name. The bureau must investigate and respond, generally within thirty days.",
    keyPoints: [
      "Audit, confirm, dispute — in that order",
      "Bureaus generally respond within 30 days",
      "Late or weak responses move the file up",
    ],
    nextQuestion: "What is hurting you most right now?",
    inputType: "multi_select",
    quickReplies: ["Collections", "Late payments", "Charge-offs", "Accounts not mine", "Hard inquiries", "Bankruptcy or judgment", "Not sure"],
    inputPlaceholder: "",
    actionItems: [],
    encouragement: "Knowing the steps takes the guesswork out.",
    ctaLabel: "Next",
    minutesRemaining: 2,
  },
  portal: {
    id: "portal",
    headline: "Your command center, in one place",
    message:
      "This portal is your command center. Documents holds your ID, proof of address, reports, and any mail you receive. Reports and Audit shows your three-bureau audit, every account compared side by side and explained in plain language. Disputes holds each letter prepared in your name, ready for your review and signature on one screen.\n\nTracking shows every dispute, who it went to, the date it was delivered, and its current status. The Deadline Clock counts down the legal response deadline for each open dispute. The Freeze Center tracks security freezes until each one is confirmed, and Messages is a direct line to the case team, with full history.",
    avatarScript:
      "This portal is your command center. Documents holds your papers. Reports and Audit shows your three-bureau audit in plain language. Disputes holds each letter for your review and signature. Tracking and the Deadline Clock keep every date in view.",
    keyPoints: [
      "Documents, audit, and disputes in one place",
      "Every dispute shows who got it and when",
      "The Deadline Clock counts down each response window",
    ],
    nextQuestion: "How do you want updates?",
    inputType: "single_select",
    quickReplies: ["Text me", "Email me", "Both", "I will check the portal"],
    inputPlaceholder: "",
    actionItems: [],
    encouragement: "Everything stays visible here, nothing in the dark.",
    ctaLabel: "Show me the timeline",
    minutesRemaining: 1,
  },
  timeline: {
    id: "timeline",
    headline: "A calendar you can hold us to",
    message:
      "Here is the calendar. Days 1 to 5: your file is opened and your reports are audited once your ID, proof of address, and reports are uploaded. You confirm the facts with a few taps, then review and sign your first disputes before they are mailed. About day 30 after the bureau receives a dispute, its investigation deadline arrives.\n\nThe deadline can extend to 45 days in limited cases, such as when more information is sent mid-investigation. Within 5 business days after the investigation ends, written results go out, and you should allow mail time. Then results are reviewed, wins are confirmed across all three bureaus, and the next round or escalation begins for anything left. Most files take more than one round.",
    avatarScript:
      "Here is the calendar. Days one to five: your file is opened and your reports are audited. About day thirty after the bureau receives a dispute, its investigation deadline arrives. Most files take more than one round.",
    keyPoints: [
      "File opened and audited in days 1 to 5",
      "Investigation deadline is about day 30",
      "Most files take more than one round",
    ],
    nextQuestion: "Anything else we should know before we start?",
    inputType: "text",
    quickReplies: ["Nothing else", "I am being sued", "Identity theft", "Lender deadline"],
    inputPlaceholder: "Lawsuits, identity theft, a closing date, anything.",
    actionItems: [],
    encouragement: "A real calendar beats a vague promise.",
    ctaLabel: "Finish setup",
    minutesRemaining: 1,
  },
  complete: {
    id: "complete",
    headline: "Your plan is set, first step ready",
    message:
      "Setup is done. Your plan is built from what you told us: your goal, your deadline, what you have ready, and what is hurting most. The case team opens your file next and checks your reports as they arrive. Nothing is disputed until you have confirmed it and signed the letter.\n\nYour first step is in the list below, and it takes under two minutes. Upload the first missing document, or get your three reports at AnnualCreditReport.com if nothing is missing yet. The First Look card will appear here when your first report is read. If it is still being prepared, you will get a message when it is ready.",
    avatarScript:
      "Setup is done. Your plan is built from what you told us: your goal, your deadline, what you have ready, and what is hurting most. Your first step is in the list below, and it takes under two minutes.",
    keyPoints: [
      "Your plan is built from your answers",
      "Nothing is disputed until you confirm and sign",
      "Your first step takes under two minutes",
    ],
    nextQuestion: "",
    inputType: "none",
    quickReplies: [],
    inputPlaceholder: "",
    actionItems: [
      "Upload your first missing document",
      "Get your three reports at AnnualCreditReport.com",
      "Watch for your First Look card",
    ],
    encouragement: "You are set up. The next move is yours.",
    ctaLabel: "Go to my portal",
    minutesRemaining: 0,
  },
};

export function stepIndex(stepId: StepId): number {
  return STEP_ORDER.indexOf(stepId);
}

export function nextStepId(stepId: StepId): StepId | null {
  const i = stepIndex(stepId);
  return i >= 0 && i < STEP_ORDER.length - 1 ? STEP_ORDER[i + 1] : null;
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter((w) => w.length > 0).length;
}
