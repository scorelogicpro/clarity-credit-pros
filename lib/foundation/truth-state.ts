/**
 * Unified truth-state model — Master Prompt I.4.
 *
 * Every fact carries exactly one source label and one confirmation state.
 * An inference never becomes a confirmed fact. Promotion requires evidence
 * and is logged with who or what promoted it. An UNCONFIRMED fact never
 * becomes an allegation.
 */

export const SOURCE_LABELS = [
  "VERIFIED_INFORMATION",
  "AGENCY_CONFIRMED",
  "REPORT-SHOWN",
  "CONSUMER-PROVIDED_INFORMATION",
  "UNVERIFIED_INFORMATION",
  "AI_INFERENCE",
] as const;

export type SourceLabel = (typeof SOURCE_LABELS)[number];

export const CONFIRMATION_STATES = [
  "CONFIRMED",
  "UNCONFIRMED",
  "CONTRADICTED",
] as const;

export type ConfirmationState = (typeof CONFIRMATION_STATES)[number];

export interface TruthState {
  sourceLabel: SourceLabel;
  confirmationState: ConfirmationState;
  /** What "CONFIRMED" means for this label, per I.4. */
  confirmedAs: string;
}

/** REPORT-SHOWN is confirmed only as "reported", never as "true". */
export function truthStateFor(
  sourceLabel: SourceLabel,
  confirmationState: ConfirmationState,
): TruthState {
  if (sourceLabel === "REPORT-SHOWN") {
    return {
      sourceLabel,
      confirmationState,
      confirmedAs:
        confirmationState === "CONFIRMED"
          ? "reported on the consumer's report"
          : "reported on the consumer's report; not confirmed as true",
    };
  }
  if (sourceLabel === "CONSUMER-PROVIDED_INFORMATION") {
    return {
      sourceLabel,
      confirmationState,
      confirmedAs:
        "confirmed for use in the consumer's own first-person statements; UNCONFIRMED as an external fact",
    };
  }
  if (sourceLabel === "AI_INFERENCE") {
    return {
      sourceLabel,
      confirmationState: "UNCONFIRMED",
      confirmedAs: "unconfirmed until promoted by evidence",
    };
  }
  return {
    sourceLabel,
    confirmationState,
    confirmedAs:
      confirmationState === "CONFIRMED"
        ? "supported by an official source or reliable agency documentation"
        : "not independently confirmed",
  };
}

/** An UNCONFIRMED fact must never become an allegation (I.4). */
export function mayAllege(truth: TruthState): boolean {
  return truth.confirmationState === "CONFIRMED" && truth.sourceLabel !== "AI_INFERENCE";
}
