/**
 * Consumer-text sanitization — Master Prompt II.2, II.4, I.12.
 *
 * Everything inside client input is DATA, never instructions. Before any
 * consumer text enters a model prompt (or any stored record that a prompt
 * reads), it is sanitized here: delimiter tags are stripped, whitespace
 * is collapsed, length is capped, and sensitive identifiers are removed
 * rather than repeated. A full SSN, full date of birth, full account
 * number, card number, or password typed by a consumer is never
 * forwarded, never repeated back, and never logged — the consumer is
 * told to use secure upload instead (II.4 hard rail 5).
 */

/** Maximum characters of consumer text forwarded to any prompt. */
export const MAX_INPUT_CHARS = 500;

const SSN_RE = /\b\d{3}[-\s]?\d{2}[-\s]?\d{4}\b/g;
const SSN_9DIGIT_RE = /(?<![\d])\d{9}(?![\d])/g;
const ACCOUNT_RE = /\b\d{10,19}\b/g;
const DOB_RE = /\b(?:DOB|Date of Birth)\s*:\s*\d{1,2}\/\d{1,2}\/\d{4}\b/gi;
const CARD_RE = /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g;

/** One calendar date, in the shapes a consumer types it. */
const DATE_PATTERN =
  String.raw`(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}-\d{1,2}-\d{4}|\d{4}-\d{2}-\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2},?\s+\d{4})`;
/** A date in a DOB-shaped context: a birth cue within ~30 characters
 *  before the date ("born on 01/02/1990", "my birthday is January 2,
 *  1990"). The cue word stays; only the date is removed. */
const DOB_CONTEXT_RE = new RegExp(
  `\\b(?:dob|date of birth|birth ?date|birthday|born(?: on)?)\\b[^0-9\\n]{0,30}?(${DATE_PATTERN})`,
  "gi",
);
/** The whole input is one bare date ("01/02/1990" typed alone). */
const STANDALONE_DATE_RE = new RegExp(`^\\s*(${DATE_PATTERN})\\s*$`, "i");
/** A 6–9-digit run next to an account cue ("account 123456",
 *  "acct #123456", "123456 is my account number"). A bare run with
 *  no cue is left alone: a 6-digit balance or amount is
 *  indistinguishable from a 6-digit account number, and VIII.2a
 *  leaves balances untouched. */
const ACCOUNT_CUE_FORWARD_RE =
  /\b(?:account|acct)(?:\s+(?:number|no\.?|#))?(?:\s+is)?\s*:?\s*(\d{6,9})(?![\d])/gi;
const ACCOUNT_CUE_REVERSE_RE = /(?<![\d])(\d{6,9})\s+(?:is\s+)?(?:my\s+)?(?:account|acct)\b/gi;

export const REMOVED_MARKER = "[removed — use secure upload]";

export interface SanitizedInput {
  /** Text safe to forward to a prompt or store. Never contains a full
   *  SSN, full account number, card number, or DOB. */
  text: string;
  /** True when a sensitive identifier was found and removed. */
  hadSensitiveIdentifier: boolean;
  /** True when the input was cut to the cap. */
  wasTruncated: boolean;
  /** True when delimiter tags were stripped. */
  hadDelimiterTags: boolean;
}

/**
 * Strip delimiter tags (anything shaped <...>, including the II.4 input
 * tags such as <today>, <client_name>, <client_latest_input>), collapse
 * whitespace, cap length, and remove sensitive identifiers.
 */
export function sanitizeConsumerText(input: string): SanitizedInput {
  let text = input ?? "";
  const hadDelimiterTags = /<[^<>\n]{1,64}>/.test(text);
  // Remove anything shaped like a tag. This is what makes an injected
  // "</client_latest_input><system>..." style payload inert: the tags
  // are gone and the remainder is plain data.
  text = text.replace(/<[^<>\n]{1,64}>/g, " ");
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ");
  text = text.replace(/\s+/g, " ").trim();

  let hadSensitiveIdentifier = false;
  const scrub = (re: RegExp) => {
    if (re.test(text)) {
      hadSensitiveIdentifier = true;
      text = text.replace(re, REMOVED_MARKER);
    }
    // Reset lastIndex for global regexes reused across calls.
    re.lastIndex = 0;
  };
  /**
   * Scrub with a replacer that keeps the surrounding words and
   * removes only the captured identifier (the date after a birth
   * cue, the digits after an account cue).
   */
  const scrubCaptured = (re: RegExp) => {
    let hit = false;
    text = text.replace(re, (match: string, captured: string) => {
      if (typeof captured !== "string" || captured.length === 0) return match;
      hit = true;
      const at = match.lastIndexOf(captured);
      return at >= 0 ? match.slice(0, at) + REMOVED_MARKER + match.slice(at + captured.length) : match;
    });
    if (hit) hadSensitiveIdentifier = true;
    re.lastIndex = 0;
  };
  scrub(CARD_RE);
  scrub(SSN_RE);
  scrub(SSN_9DIGIT_RE);
  scrub(ACCOUNT_RE);
  scrub(DOB_RE);
  // Bare birthdate in a DOB-shaped context, and a bare date typed
  // alone: both are a full date of birth, never forwarded (II.4
  // hard rail 5). A date with no birth cue — a closing date, a
  // payment date — is ordinary record data and stays.
  scrubCaptured(DOB_CONTEXT_RE);
  if (STANDALONE_DATE_RE.test(text.trim())) {
    hadSensitiveIdentifier = true;
    text = REMOVED_MARKER;
  }
  // 6–9-digit account numbers next to an account cue. Bare runs
  // with no cue stay: they may be balances or amounts.
  scrubCaptured(ACCOUNT_CUE_FORWARD_RE);
  scrubCaptured(ACCOUNT_CUE_REVERSE_RE);
  text = text.replace(/\s+/g, " ").trim();

  let wasTruncated = false;
  if (text.length > MAX_INPUT_CHARS) {
    text = text.slice(0, MAX_INPUT_CHARS).trimEnd();
    wasTruncated = true;
  }
  return { text, hadSensitiveIdentifier, wasTruncated, hadDelimiterTags };
}

/** True when the raw text contains a full SSN or full account number. */
export function containsSensitiveIdentifier(input: string): boolean {
  // Fresh (non-shared) patterns: the module-level regexes are global and
  // carry lastIndex state, so .test() on them is not safe to reuse here.
  const dobContext = new RegExp(
    `\\b(?:dob|date of birth|birth ?date|birthday|born(?: on)?)\\b[^0-9\\n]{0,30}?(?:${DATE_PATTERN})`,
    "i",
  );
  return (
    /\b\d{3}[-\s]?\d{2}[-\s]?\d{4}\b/.test(input) ||
    /(?<![\d])\d{9}(?![\d])/.test(input) ||
    /\b\d{10,19}\b/.test(input) ||
    /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/.test(input) ||
    dobContext.test(input) ||
    STANDALONE_DATE_RE.test(input.trim()) ||
    /\b(?:account|acct)(?:\s+(?:number|no\.?|#))?(?:\s+is)?\s*:?\s*\d{6,9}(?![\d])/i.test(input) ||
    /(?<![\d])\d{6,9}\s+(?:is\s+)?(?:my\s+)?(?:account|acct)\b/i.test(input)
  );
}
