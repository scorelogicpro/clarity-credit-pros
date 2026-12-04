/**
 * Onboarding red flags — Master Prompt II.4 (RED FLAGS), I.9, II.6.
 *
 * Detection runs on the SANITIZED consumer text and on the selected
 * quick replies. A flag is a routing signal, never an allegation:
 * - identity_theft opens Identity Protection Mode and adds the §7
 *   identity-theft questions to the confirmation checklist. No block
 *   request is drafted until the § 1681c-2 elements are in hand
 *   (test 16).
 * - active_lawsuit / bankruptcy route to a case manager immediately.
 * - time_sensitive_deadline reorders the plan around the date.
 * - needs_human creates a case-manager task immediately, at the step
 *   where it was raised, without waiting for completion (II.6).
 * - Crisis language drops the step content entirely and responds with
 *   care plus the 988 Suicide and Crisis Lifeline.
 */

export interface OnboardingFlags {
  needs_human: boolean;
  identity_theft: boolean;
  active_lawsuit: boolean;
  bankruptcy: boolean;
  time_sensitive_deadline: boolean;
}

export const EMPTY_FLAGS: OnboardingFlags = {
  needs_human: false,
  identity_theft: false,
  active_lawsuit: false,
  bankruptcy: false,
  time_sensitive_deadline: false,
};

export function mergeFlags(a: OnboardingFlags, b: OnboardingFlags): OnboardingFlags {
  return {
    needs_human: a.needs_human || b.needs_human,
    identity_theft: a.identity_theft || b.identity_theft,
    active_lawsuit: a.active_lawsuit || b.active_lawsuit,
    bankruptcy: a.bankruptcy || b.bankruptcy,
    time_sensitive_deadline: a.time_sensitive_deadline || b.time_sensitive_deadline,
  };
}

const LAWSUIT_RES = [
  /being sued/i,
  /i am being sued/i,
  /served (with )?papers/i,
  /court date/i,
  /garnish/i,
  /lawsuit/i,
  /sued me/i,
];
const IDENTITY_THEFT_RES = [
  /identity theft/i,
  /fraud/i,
  /not mine/i,
  /accounts? (are )?not (mine|theirs)/i,
  /stolen identity/i,
  /someone opened/i,
];
const BANKRUPTCY_RES = [/bankrupt/i, /chapter\s*7/i, /chapter\s*13/i];
const PRICING_RES = [/how much (does|do) (it|this) cost/i, /\bprice\b/i, /\bpricing\b/i, /refund/i, /billing/i, /contract/i, /fee/i];
const GUARANTEE_RES = [/guarantee/i, /promise me/i, /promise (it|that|you)/i, /delete (it|this) for sure/i, /100%/i];
/**
 * Threatening language (II.4 RED FLAGS: "threatening language ...
 * -> flags.needs_human"). Kept narrow on purpose: a threat to sue
 * the company, to involve a lawyer, or of physical harm. An angry
 * "or I will leave" is not a threat, and "being sued" is the
 * active_lawsuit flag, not this one.
 */
const THREAT_RES = [
  /i('ll| will) sue you/i,
  /see you in court/i,
  /my (lawyer|attorney) will (hear|be hearing|contact)/i,
  /take legal action against you/i,
  /i('ll| will) (kill|hurt|harm|destroy) you/i,
  /you('ll| will) (hear from|be hearing from) my (lawyer|attorney)/i,
  /you('ll| will) regret (this|it)/i,
];
const CRISIS_RES = [
  /kill myself/i,
  /suicide/i,
  /self-?harm/i,
  /hurt myself/i,
  /end my life/i,
  /don'?t want to (live|be here)/i,
];

/** True when the text is a crisis signal. Nothing else is rendered then. */
export function isCrisis(text: string): boolean {
  return CRISIS_RES.some((re) => re.test(text));
}

export const CRISIS_MESSAGE =
  "Thank you for telling us. You matter, and help is here right now. " +
  "Call or text 988 in the US to reach the Suicide and Crisis Lifeline, any time, day or night. " +
  "You do not need to finish this setup now. A member of the case team has been alerted and will check in with you.";

export interface FlagDetection {
  flags: OnboardingFlags;
  /** One calm sentence to add to the step message, per II.4, or "" */
  flagSentence: string;
  crisis: boolean;
}

/**
 * Detect flags from one sanitized answer (free text and/or quick replies).
 * `stepId` and the raw quick-reply selections let timeline answers set
 * flags; the deadline flag comes only from a date the consumer mentions
 * (see isDeadlineInside30Days below), never from a timeline selection —
 * the "Under 30 days" selection was removed by owner instruction
 * (2026-11-19).
 *
 * Each flag is evaluated INDEPENDENTLY (II.4: "Set the matching flag"):
 * an answer that matches lawsuit, identity theft, and bankruptcy sets
 * all three, and each adds its ONE calm sentence to the message.
 * `time_sensitive_deadline` sets `needs_human` like every other flag.
 * `now` is injectable so the 30-day test is deterministic in tests.
 */
export function detectFlags(input: { text: string; quickReplies?: string[]; stepId?: string; now?: Date }): FlagDetection {
  const haystack = [input.text, ...(input.quickReplies ?? [])].join(" ");
  const flags: OnboardingFlags = { ...EMPTY_FLAGS };
  const sentences: string[] = [];

  if (isCrisis(haystack)) {
    return { flags: { ...EMPTY_FLAGS, needs_human: true }, flagSentence: "", crisis: true };
  }
  if (LAWSUIT_RES.some((re) => re.test(haystack))) {
    flags.active_lawsuit = true;
    flags.needs_human = true;
    sentences.push(
      "A lawsuit has its own court deadline that disputes do not pause; the case team is being alerted now, and you should speak with a consumer attorney before that deadline.",
    );
  }
  if (IDENTITY_THEFT_RES.some((re) => re.test(haystack))) {
    flags.identity_theft = true;
    flags.needs_human = true;
    sentences.push(
      "This follows a faster track — an FTC identity theft report at IdentityTheft.gov lets us demand the bureaus block those accounts.",
    );
  }
  if (BANKRUPTCY_RES.some((re) => re.test(haystack))) {
    flags.bankruptcy = true;
    flags.needs_human = true;
    sentences.push(
      "An active bankruptcy changes what can be disputed and when; the team will review before anything is sent.",
    );
  }
  if (isDeadlineInside30Days(haystack, input.now ?? new Date())) {
    // The deadline flag sets needs_human like every other flag
    // (II.4 general rule). The spec gives this bullet no sentence,
    // so none is added — the plan is reordered around the date by
    // deliverable F, not by the step message.
    flags.time_sensitive_deadline = true;
    flags.needs_human = true;
  }
  if (THREAT_RES.some((re) => re.test(haystack))) {
    // Threatening language -> needs_human (II.4 RED FLAGS). No
    // sentence: the flag routes the conversation to a case manager,
    // and no calm sentence is specified for this bullet.
    flags.needs_human = true;
  }
  if (PRICING_RES.some((re) => re.test(haystack)) || GUARANTEE_RES.some((re) => re.test(haystack))) {
    // Pricing / fees / refunds / contract terms and guarantee demands go
    // to the team through Messages (II.4 hard rail 6). Never answered here.
    flags.needs_human = true;
    sentences.push(
      "That question is one for the case team, so it has been sent to them through Messages and they will answer you there.",
    );
  }
  return { flags, flagSentence: sentences.join(" "), crisis: false };
}

// --- Deadline date arithmetic (II.4: "inside 30 days") --------------------

const DEADLINE_CUE_RE = /closing date|closing|lender deadline|lease (date|deadline)|deadline/gi;
const MONTH_NAMES: Record<string, number> = {
  january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3,
  may: 4, june: 5, jun: 5, july: 6, jul: 6, august: 7, aug: 7, september: 8,
  sep: 8, sept: 8, october: 9, oct: 9, november: 10, nov: 10, december: 11, dec: 11,
};
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12,
};

function utcDate(year: number, month: number, day: number): Date | null {
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
    ? date
    : null;
}

/**
 * Every date expression in `window`, each with its character offset
 * from the window start: numeric (MM/DD/YYYY, MM-DD-YYYY, ISO),
 * long-form ("June 15, 2026"), and relative ("in 6 days", "in two
 * weeks", "in six months").
 */
function deadlineDateCandidates(window: string, now: Date): { at: number; date: Date }[] {
  const out: { at: number; date: Date }[] = [];
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const push = (at: number, date: Date | null) => {
    if (date) out.push({ at, date });
  };
  for (const m of window.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) {
    push(m.index ?? 0, utcDate(Number(m[3]), Number(m[1]) - 1, Number(m[2])));
  }
  for (const m of window.matchAll(/\b(\d{1,2})-(\d{1,2})-(\d{4})\b/g)) {
    push(m.index ?? 0, utcDate(Number(m[3]), Number(m[1]) - 1, Number(m[2])));
  }
  for (const m of window.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    push(m.index ?? 0, utcDate(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }
  for (const m of window.matchAll(
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi,
  )) {
    const month = MONTH_NAMES[m[1].toLowerCase().replace(".", "")];
    push(m.index ?? 0, utcDate(Number(m[3]), month, Number(m[2])));
  }
  for (const m of window.matchAll(
    /\bin\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\s+(days?|weeks?|months?)\b/gi,
  )) {
    const n = NUMBER_WORDS[m[1].toLowerCase()] ?? Number(m[1]);
    if (!Number.isFinite(n) || n < 0) continue;
    const date = new Date(today.getTime());
    if (m[2].toLowerCase().startsWith("day")) date.setUTCDate(date.getUTCDate() + n);
    else if (m[2].toLowerCase().startsWith("week")) date.setUTCDate(date.getUTCDate() + n * 7);
    else date.setUTCMonth(date.getUTCMonth() + n);
    push(m.index ?? 0, date);
  }
  return out;
}

/**
 * True when the text names a closing / lease / lender deadline inside
 * 30 days. For each deadline cue, the date expression NEAREST the cue
 * (25 characters before it to 60 after it) is the deadline date, so a
 * birthdate or an unrelated date elsewhere in the answer cannot set
 * or clear the flag. When a date IS given and it is more than 30 days
 * out (or already past), the flag does NOT fire — "closing date in
 * six months" is not an inside-30-days deadline. When no date is
 * given, the cue alone flags: there is nothing to do arithmetic on,
 * and the plan still has to be sequenced around it.
 */
export function isDeadlineInside30Days(text: string, now: Date = new Date()): boolean {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let sawCue = false;
  let sawDatedCue = false;
  for (const cue of text.matchAll(DEADLINE_CUE_RE)) {
    sawCue = true;
    const cueAt = cue.index ?? 0;
    const windowStart = Math.max(0, cueAt - 25);
    const window = text.slice(windowStart, cueAt + (cue[0]?.length ?? 0) + 60);
    const cueInWindow = cueAt - windowStart;
    const candidates = deadlineDateCandidates(window, now);
    if (candidates.length === 0) continue;
    sawDatedCue = true;
    candidates.sort((a, b) => Math.abs(a.at - cueInWindow) - Math.abs(b.at - cueInWindow));
    const days = Math.round((candidates[0].date.getTime() - today.getTime()) / 86400000);
    if (days >= 0 && days <= 30) return true;
  }
  // No cue at all: no deadline. A cue with no date: flag on the cue.
  // A cue whose nearest date is outside 30 days: do not flag.
  return sawCue && !sawDatedCue;
}
