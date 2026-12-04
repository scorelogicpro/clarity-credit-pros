/**
 * Cumulative captured profile — Master Prompt II.5, II.6, I.4.
 *
 * The profile is rebuilt from ALL previous responses plus the latest
 * input on every call. Only what the consumer actually said is recorded;
 * anything not yet stated stays "unknown" or []. Every value carries the
 * source label CONSUMER-PROVIDED INFORMATION (I.4) — onboarding answers
 * prefill and prioritize, and are never, on their own, the basis for a
 * dispute allegation, a sworn statement, or an identity-theft block
 * request (Part III §7 confirmation still runs).
 *
 * Every consumer-entered field is asked once across all three engines
 * (test 18): each step writes to distinct profile keys, and the wizard
 * never re-asks a key that already has a value.
 */

import type { OnboardingFlags } from "./flags";

export type GoalCategory =
  | "home" | "auto" | "rental" | "lower_rates" | "business_funding"
  | "employment" | "cleanup" | "unknown";
export type TargetTimeline =
  | "1_3_months" | "3_6_months" | "6_12_months" | "no_deadline" | "unknown";
export type DocumentKind = "photo_id" | "proof_of_address" | "credit_reports" | "letters";
export type ProblemType =
  | "collections" | "late_payments" | "charge_offs" | "not_mine" | "inquiries" | "public_records" | "unknown";
export type UpdatePreference = "text" | "email" | "both" | "portal" | "unknown";
export type ExperienceLevel = "first_timer" | "has_disputed_before" | "burned_before" | "unknown";
export type Sentiment = "anxious" | "ashamed" | "angry" | "skeptical" | "motivated" | "neutral";

export interface CapturedProfile {
  goal_category: GoalCategory;
  goal_summary: string;
  target_timeline: TargetTimeline;
  documents_ready: DocumentKind[];
  problem_types: ProblemType[];
  update_preference: UpdatePreference;
  experience_level: ExperienceLevel;
  sentiment: Sentiment;
  notes_for_team: string;
  /** I.4 source label for every value in this profile. */
  source_label: "CONSUMER-PROVIDED INFORMATION";
}

export const EMPTY_PROFILE: CapturedProfile = {
  goal_category: "unknown",
  goal_summary: "",
  target_timeline: "unknown",
  documents_ready: [],
  problem_types: [],
  update_preference: "unknown",
  experience_level: "unknown",
  sentiment: "neutral",
  notes_for_team: "",
  source_label: "CONSUMER-PROVIDED INFORMATION",
};

const GOAL_MAP: Record<string, GoalCategory> = {
  "Buy a home": "home",
  "Get a car": "auto",
  "Lower my rates": "lower_rates",
  "Rent a place": "rental",
  "Business funding": "business_funding",
  "Fix errors": "cleanup",
};
const TIMELINE_MAP: Record<string, TargetTimeline> = {
  "1 to 3 months": "1_3_months",
  "3 to 6 months": "3_6_months",
  "6 to 12 months": "6_12_months",
  "No deadline": "no_deadline",
};
/**
 * The display label for a stored timeline enum (fix round 4,
 * 2026-11-22). completeRecap rendered the enum with underscores
 * turned to spaces ("3_6_months" -> "3 6 months"), dropping the
 * word "to" — the quick reply the consumer picked was "3 to 6
 * months". The label is the single source of truth for the words
 * shown back to the consumer; renderers must use it, never the
 * enum with a string replace.
 */
export const TIMELINE_LABELS: Record<TargetTimeline, string> = {
  "1_3_months": "1 to 3 months",
  "3_6_months": "3 to 6 months",
  "6_12_months": "6 to 12 months",
  no_deadline: "No deadline",
  unknown: "unknown",
};
const DOCUMENT_MAP: Record<string, DocumentKind> = {
  "Photo ID": "photo_id",
  "Proof of address": "proof_of_address",
  "Credit reports": "credit_reports",
  "Letters I received": "letters",
};
const PROBLEM_MAP: Record<string, ProblemType> = {
  Collections: "collections",
  "Late payments": "late_payments",
  "Charge-offs": "charge_offs",
  "Accounts not mine": "not_mine",
  "Hard inquiries": "inquiries",
  "Bankruptcy or judgment": "public_records",
};
const UPDATE_MAP: Record<string, UpdatePreference> = {
  "Text me": "text",
  "Email me": "email",
  Both: "both",
  "I will check the portal": "portal",
};

const TIMELINE_VALUES: readonly string[] = ["1_3_months", "3_6_months", "6_12_months", "no_deadline", "unknown"];

/**
 * Normalize a stored target_timeline on read. The "Under 30 days"
 * selection was removed by owner instruction (2026-11-19), so a legacy
 * stored value of "under_30_days" becomes "unknown" — never mapped to
 * another bucket, never presented anywhere. Any other unknown value
 * also becomes "unknown".
 */
export function normalizeTargetTimeline(value: unknown): TargetTimeline {
  return typeof value === "string" && (TIMELINE_VALUES as readonly string[]).includes(value)
    ? (value as TargetTimeline)
    : "unknown";
}

/** One step's answer, as the wizard records it. */
export interface StepAnswer {
  stepId: string;
  /** Selected quick replies (may be empty for a skipped step). */
  quickReplies: string[];
  /** Free-text answer, already sanitized (may be ""). */
  text: string;
  skipped: boolean;
}

function inferExperienceAndSentiment(text: string): { experience_level: ExperienceLevel; sentiment: Sentiment } {
  const t = text.toLowerCase();
  let experience_level: ExperienceLevel = "unknown";
  if (/disputed before|dispute before|tried (this )?before|did this before/.test(t)) experience_level = "has_disputed_before";
  if (/burned|scammed|ripped off|took my money|past company/.test(t)) experience_level = "burned_before";
  let sentiment: Sentiment = "neutral";
  if (/angry|furious|furious|mad\b/.test(t)) sentiment = "angry";
  else if (/anxious|worried|scared|nervous/.test(t)) sentiment = "anxious";
  else if (/ashamed|embarrass|shame/.test(t)) sentiment = "ashamed";
  else if (/skeptical|don'?t trust|doubt|scam/.test(t)) sentiment = "skeptical";
  else if (/ready|let'?s go|motivated|excited/.test(t)) sentiment = "motivated";
  return { experience_level, sentiment };
}

/**
 * What the consumer actually has ready, from the session's upload
 * state — not from what anyone tapped (chain fix round 2).
 *
 * Root cause of the Done-step lie: documents_ready was derived
 * ONLY from the documents step's quick replies (buildCapturedProfile
 * below), but that step asks no question — owner instruction
 * 2026-11-20 removed it — so quickReplies is always [] and
 * documents_ready was ALWAYS empty, whatever was uploaded. The
 * complete step's recap then showed no "Ready now" line and its
 * first steps read as if nothing had been uploaded ("Upload your
 * first missing document / Get your three reports"), even after a
 * successful upload. The step route overlays this onto the profile
 * before every render, and renderStep treats it as system-computed
 * (like the deterministic flags and first_look_line): the model is
 * never asked what is uploaded, because it cannot know.
 *
 * "letters" is never included: letter uploads are not tracked on
 * the session, so claiming them would invent state.
 */
export function documentsReadyFromUploads(input: {
  uploadSlots?: { status: string }[];
  identityImages?: { photoId: unknown; proofOfAddress: unknown };
}): DocumentKind[] {
  const out: DocumentKind[] = [];
  if ((input.uploadSlots ?? []).some((s) => s.status === "uploaded")) out.push("credit_reports");
  if (input.identityImages?.photoId) out.push("photo_id");
  if (input.identityImages?.proofOfAddress) out.push("proof_of_address");
  return out;
}

/**
 * Rebuild the cumulative profile from every recorded answer.
 * Never guesses: a key the consumer has not answered stays unknown/[].
 */
export function buildCapturedProfile(answers: StepAnswer[]): CapturedProfile {
  const profile: CapturedProfile = {
    ...EMPTY_PROFILE,
    documents_ready: [],
    problem_types: [],
  };
  for (const answer of answers) {
    if (answer.skipped) continue;
    const first = answer.quickReplies[0] ?? "";
    switch (answer.stepId) {
      case "welcome": {
        if (GOAL_MAP[first]) {
          profile.goal_category = GOAL_MAP[first];
          profile.goal_summary = first;
        } else if (answer.text) {
          // "Their goal in under 12 words, their phrasing" (II.5) —
          // the model path already truncates to 12 words; the
          // deterministic path must match it (Tier 4, S1-03). An
          // 80-character slice can exceed 12 words.
          profile.goal_summary = answer.text.split(/\s+/).filter(Boolean).slice(0, 12).join(" ");
        }
        break;
      }
      case "goals": {
        if (TIMELINE_MAP[first]) profile.target_timeline = TIMELINE_MAP[first];
        break;
      }
      case "documents": {
        for (const q of answer.quickReplies) {
          const kind = DOCUMENT_MAP[q];
          if (kind && !profile.documents_ready.includes(kind)) profile.documents_ready.push(kind);
        }
        break;
      }
      case "process": {
        for (const q of answer.quickReplies) {
          const kind = PROBLEM_MAP[q];
          if (kind && !profile.problem_types.includes(kind)) profile.problem_types.push(kind);
        }
        break;
      }
      case "portal": {
        if (UPDATE_MAP[first]) profile.update_preference = UPDATE_MAP[first];
        break;
      }
      case "timeline": {
        if (answer.text) {
          profile.notes_for_team = answer.text.split(/\s+/).slice(0, 40).join(" ");
        }
        break;
      }
      default:
        break;
    }
    // Sentiment / experience come only from the consumer's own words.
    const inferred = inferExperienceAndSentiment([answer.text, ...answer.quickReplies].join(" "));
    if (inferred.experience_level !== "unknown") profile.experience_level = inferred.experience_level;
    if (inferred.sentiment !== "neutral") profile.sentiment = inferred.sentiment;
  }
  return profile;
}

/**
 * Which profile keys each step writes. Used by test 18: no two steps
 * write the same key, so no field is ever asked twice.
 */
export const STEP_PROFILE_KEYS: Record<string, string[]> = {
  welcome: ["goal_category", "goal_summary"],
  goals: ["target_timeline"],
  documents: ["documents_ready"],
  process: ["problem_types"],
  portal: ["update_preference"],
  timeline: ["notes_for_team"],
  complete: [],
};

export function profileKeysAreDisjoint(): boolean {
  const seen = new Set<string>();
  for (const keys of Object.values(STEP_PROFILE_KEYS)) {
    for (const k of keys) {
      if (seen.has(k)) return false;
      seen.add(k);
    }
  }
  return true;
}

export type { OnboardingFlags };
