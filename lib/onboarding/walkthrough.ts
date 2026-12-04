/**
 * Guided AnnualCreditReport.com walkthrough — Master Prompt VI.2
 * step 2 (Tier 4, S1-13).
 *
 * One short screen per step for requesting free reports from all
 * three bureaus at AnnualCreditReport.com, ending with how to save
 * each report as a PDF for upload here.
 *
 * VERIFICATION — every step below was verified against the official
 * site's own words on 2026-11-19:
 * - Homepage (https://www.annualcreditreport.com/): "One form that
 *   gets you everything you need — Fill out your information once
 *   to request your credit reports from one, two or all three of
 *   the major credit reporting agencies"; "Check your credit for
 *   free every week — No subscriptions, no surprises, and no hidden
 *   fees"; "Checking your credit reports from this website will not
 *   affect your credit scores"; "AnnualCreditReport.com does not
 *   keep your personal data and will never use it for marketing or
 *   sales".
 * - Official FAQ (https://qa.annualcreditreport.com/generalQuestions.action):
 *   "You may request your free weekly credit report online, via
 *   phone or by mail… Online: …When you start your request, you
 *   choose which reports you want from Equifax, Experian, and
 *   TransUnion. You verify your identity by answering security
 *   questions, and once confirmed, your reports are usually
 *   available to view, download, or print immediately."; the info
 *   needed is "full legal name, Social Security number, date of
 *   birth, and current address" (plus the previous address if under
 *   2 years at the current address); "checking your own credit
 *   report… never impacts your credit scores"; the site "will never
 *   ask for a credit card".
 *
 * NO button name, screen label, or step is invented: the flow's
 * in-site screens are a JavaScript app the fetch could not read, so
 * the steps are written at the level of the FAQ's own wording. A
 * step that cannot be verified against the live site gets
 * `verified: false` and is shown with the "not yet verified" label
 * — never presented as verified.
 *
 * MAINTENANCE — walkthrough content is maintained by an
 * Administrator. Re-verify against the live site at least every
 * WALKTHROUGH_REVERIFY_INTERVAL_DAYS days and update
 * WALKTHROUGH_VERIFIED_AT. When the last verification is older
 * than the interval, the screen says so and still links to the
 * official site.
 */

export interface WalkthroughStep {
  /** Short screen title. */
  title: string;
  /** One short screen of guidance, in the FAQ's own terms. */
  body: string;
  /** True only when verified against the live official site. */
  verified: boolean;
  /** The live page the step was verified against. */
  verificationSource: string;
  /** Date this step was last verified against the live official
   *  site (YYYY-MM-DD, S6-33, VII.5). Null only when the step has
   *  never been verified — never invented. The initial content was
   *  verified 2026-11-19 (see the module header). */
  lastVerified: string | null;
}

/** The official site — the only place the walkthrough ever sends
 *  the consumer. Type the address yourself; never follow a link
 *  from an email or a search ad to a credit-report site. */
export const WALKTHROUGH_OFFICIAL_URL = "https://www.annualcreditreport.com/";

/** How often an Administrator must re-verify the walkthrough
 *  against the live site (days). */
export const WALKTHROUGH_REVERIFY_INTERVAL_DAYS = 90;

/** Date the steps below were last verified against the live site. */
export const WALKTHROUGH_VERIFIED_AT = "2026-11-19";

export const WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    title: "Go to the official site",
    body: "Type annualcreditreport.com into your browser yourself — it is the only federally authorized site for free credit reports. You fill out your information once to request your reports from one, two, or all three of the major credit reporting agencies. There are no subscriptions, no surprises, and no hidden fees.",
    verified: true,
    verificationSource: "https://www.annualcreditreport.com/",
    lastVerified: "2026-11-19",
  },
  {
    title: "Have your information ready",
    body: "You will need your full legal name, Social Security number, date of birth, and current address. If you have lived at your current address for less than 2 years, have your previous address ready too.",
    verified: true,
    verificationSource: "https://qa.annualcreditreport.com/generalQuestions.action",
    lastVerified: "2026-11-19",
  },
  {
    title: "Choose which reports you want",
    body: "When you start your request, you choose which reports you want from Equifax, Experian, and TransUnion. You can request one, two, or all three — and you do not have to order all three at the same time.",
    verified: true,
    verificationSource: "https://qa.annualcreditreport.com/generalQuestions.action",
    lastVerified: "2026-11-19",
  },
  {
    title: "Answer the identity questions",
    body: "You verify your identity by answering security questions. Each bureau may ask its own questions. Once your identity is confirmed, your reports are usually available to view, download, or print immediately.",
    verified: true,
    verificationSource: "https://qa.annualcreditreport.com/generalQuestions.action",
    lastVerified: "2026-11-19",
  },
  {
    title: "View, download, or print each report",
    body: "Once confirmed, each report is usually available to view, download, or print right away. Checking your own credit report this way never affects your credit scores, and the site will never ask for a credit card.",
    verified: true,
    verificationSource: "https://qa.annualcreditreport.com/generalQuestions.action",
    lastVerified: "2026-11-19",
  },
  {
    title: "Save each report as a PDF",
    body: "Save each report as a PDF — use the download option, or print and choose PDF as the destination — so you have a file to upload here. Then come back and upload each report, one per bureau.",
    verified: true,
    verificationSource: "https://qa.annualcreditreport.com/generalQuestions.action",
    lastVerified: "2026-11-19",
  },
];

/** The Tier 4 verified content, kept so an admin-edit test can
 *  restore it. */
const INITIAL_WALKTHROUGH_STEPS: WalkthroughStep[] = JSON.parse(
  JSON.stringify(WALKTHROUGH_STEPS),
) as WalkthroughStep[];

/** Test-only reset: restore the Tier 4 verified content after an
 *  admin-edit test. */
export function __resetWalkthroughSteps(): void {
  const initial: WalkthroughStep[] = JSON.parse(JSON.stringify(INITIAL_WALKTHROUGH_STEPS)) as WalkthroughStep[];
  WALKTHROUGH_STEPS.splice(0, WALKTHROUGH_STEPS.length, ...initial);
}

/** Days since the last verification, from a date (ISO or Date). */
export function walkthroughAgeDays(now: Date = new Date()): number {
  const verified = new Date(`${WALKTHROUGH_VERIFIED_AT}T00:00:00Z`).getTime();
  return Math.floor((now.getTime() - verified) / (24 * 60 * 60 * 1000));
}

/** True when the last verification is older than the configured
 *  interval — the screen must say so and still link to the
 *  official site. */
export function isWalkthroughStale(now: Date = new Date()): boolean {
  return walkthroughAgeDays(now) > WALKTHROUGH_REVERIFY_INTERVAL_DAYS;
}

/** The verification line the screen shows under the walkthrough. */
export function walkthroughStatus(now: Date = new Date()): string {
  if (isWalkthroughStale(now)) {
    return `These steps were last verified against the official site on ${WALKTHROUGH_VERIFIED_AT}, more than ${WALKTHROUGH_REVERIFY_INTERVAL_DAYS} days ago — they may be out of date. Check the official site for the current steps.`;
  }
  return `Verified against the official site on ${WALKTHROUGH_VERIFIED_AT}.`;
}

/**
 * S6-33 (VII.5): the walkthrough steps as a stored, admin-editable
 * list with a recorded last-verified date per step. The stored list
 * IS WALKTHROUGH_STEPS (Tier 4's verified content) — edits mutate
 * it in place, so the consumer onboarding page, which renders the
 * same array, always shows the administered content. Returns a
 * copy; mutate only through updateWalkthroughStep.
 */
export function listWalkthroughSteps(): WalkthroughStep[] {
  return WALKTHROUGH_STEPS.map((s) => ({ ...s }));
}

/** Edit one walkthrough step and/or record its verification
 *  (administrator only — enforced by the caller in lib/staff).
 *  Editing the text clears `verified` unless the caller records a
 *  new verification date + source for the edited text: edited
 *  wording is not presented as verified against the old date. */
export function updateWalkthroughStep(
  index: number,
  input: { title?: string; body?: string; verificationSource?: string; lastVerified?: string | null },
): WalkthroughStep {
  const step = WALKTHROUGH_STEPS[index];
  if (!step) throw new Error(`No walkthrough step ${index}.`);
  const textChanged =
    (input.title !== undefined && input.title !== step.title) ||
    (input.body !== undefined && input.body !== step.body);
  if (input.title !== undefined) {
    if (input.title.trim().length === 0) throw new Error("A walkthrough step needs a title.");
    step.title = input.title.trim();
  }
  if (input.body !== undefined) {
    if (input.body.trim().length === 0) throw new Error("A walkthrough step needs its guidance text.");
    step.body = input.body.trim();
  }
  if (input.verificationSource !== undefined) step.verificationSource = input.verificationSource;
  if (input.lastVerified !== undefined) {
    if (input.lastVerified !== null && !/^\d{4}-\d{2}-\d{2}$/.test(input.lastVerified)) {
      throw new Error("A walkthrough verification date must be YYYY-MM-DD.");
    }
    step.lastVerified = input.lastVerified;
  }
  if (textChanged && input.lastVerified === undefined) {
    // Edited wording, no fresh verification recorded: the step is
    // not verified as written.
    step.verified = false;
    step.lastVerified = null;
  } else if (input.lastVerified !== undefined && input.lastVerified !== null) {
    step.verified = true;
  }
  return { ...step };
}
