/**
 * Shared intake-field registry — Master Prompt I.9 / I.10 "One
 * intake" and test 18 (Tier 4, S1-19).
 *
 * "Every consumer-entered field is asked once across all three
 * engines." Wizard-internal disjointness (STEP_PROFILE_KEYS) was
 * already done; what was missing was any cross-engine mechanism.
 * This registry is it: every intake step in every engine records
 * the fields it collects here and consults it before asking for a
 * field, so an already-collected field is reused with permission
 * instead of re-asked.
 *
 * What the registry stores: presence + the source record — NEVER the
 * value. A value lives only in its source record (the onboarding
 * session contact, the freeze profile, ...). Sensitive fields
 * (date of birth, SSN last four) are presence-only by design: the
 * registry proves the field was collected without ever holding it.
 *
 * Tier 5 consumes this from freeze intake (F-S4-05): Module 3 calls
 * `requestFieldReuse(consumerId, field, "freeze", permitted)` for
 * each intake field and skips re-asking every field that comes back
 * `reused: true`. `permitted` must be the consumer's permission to
 * reuse the field for this engine — a reuse without it is refused,
 * never silently granted.
 */

export type IntakeEngine = "onboarding" | "audit" | "freeze";

/**
 * One intake field, shared across engines. The keys are the
 * canonical names; each engine maps its own field names onto them
 * (e.g. freeze Module 3 `legalFirstName` -> `first_name`,
 * `telephone` -> `phone`).
 */
export type IntakeFieldKey =
  | "first_name"
  | "middle_name"
  | "last_name"
  | "email"
  | "phone"
  | "mailing_address"
  | "date_of_birth"
  | "ssn_last_four"
  | "state_of_residence"
  | "previous_names"
  | "previous_addresses"
  | "goal_category"
  | "goal_summary"
  | "target_timeline"
  | "documents_ready"
  | "problem_types"
  | "update_preference"
  | "identity_theft_occurred"
  | "ftc_identity_theft_report"
  | "police_report"
  | "selected_agencies";

/** Which engines collect or need each field. */
export const INTAKE_FIELD_CATALOG: Record<
  IntakeFieldKey,
  { label: string; engines: IntakeEngine[]; sensitive: boolean }
> = {
  first_name: { label: "First name", engines: ["onboarding", "freeze"], sensitive: false },
  middle_name: { label: "Middle name", engines: ["onboarding", "freeze"], sensitive: false },
  last_name: { label: "Last name", engines: ["onboarding", "freeze"], sensitive: false },
  email: { label: "Email address", engines: ["onboarding", "freeze"], sensitive: false },
  phone: { label: "Phone number", engines: ["onboarding", "freeze"], sensitive: false },
  mailing_address: { label: "Mailing address", engines: ["onboarding", "freeze"], sensitive: false },
  date_of_birth: { label: "Date of birth", engines: ["onboarding", "freeze"], sensitive: true },
  ssn_last_four: { label: "Last 4 of SSN", engines: ["onboarding"], sensitive: true },
  state_of_residence: { label: "State of residence", engines: ["freeze"], sensitive: false },
  previous_names: { label: "Previous names", engines: ["freeze"], sensitive: false },
  previous_addresses: { label: "Previous addresses", engines: ["freeze"], sensitive: false },
  goal_category: { label: "Goal category", engines: ["onboarding", "audit"], sensitive: false },
  goal_summary: { label: "Goal summary", engines: ["onboarding", "audit"], sensitive: false },
  target_timeline: { label: "Target timeline", engines: ["onboarding", "audit"], sensitive: false },
  documents_ready: { label: "Documents ready", engines: ["onboarding", "audit"], sensitive: false },
  problem_types: { label: "Problem types", engines: ["onboarding", "audit"], sensitive: false },
  update_preference: { label: "Update preference", engines: ["onboarding"], sensitive: false },
  identity_theft_occurred: { label: "Identity theft occurred", engines: ["freeze"], sensitive: false },
  ftc_identity_theft_report: { label: "FTC Identity Theft Report on file", engines: ["freeze"], sensitive: false },
  police_report: { label: "Police report on file", engines: ["freeze"], sensitive: false },
  selected_agencies: { label: "Selected specialty agencies", engines: ["freeze"], sensitive: false },
};

/** Freeze Module 3 (Part IV) intake fields, mapped onto registry keys. */
export const FREEZE_INTAKE_FIELD_MAP: Record<string, IntakeFieldKey> = {
  legalFirstName: "first_name",
  middleName: "middle_name",
  legalLastName: "last_name",
  currentAddress: "mailing_address",
  previousAddresses: "previous_addresses",
  dateOfBirth: "date_of_birth",
  email: "email",
  telephone: "phone",
  stateOfResidence: "state_of_residence",
  // Tier 5 (F-S4-05): the SSN last four is a Module 3 intake field
  // onboarding collects (contact route records `ssn_last_four`);
  // the prefill plan lists it with a masked preview.
  ssnLastFour: "ssn_last_four",
  identityTheftOccurred: "identity_theft_occurred",
  ftcIdentityTheftReport: "ftc_identity_theft_report",
  policeReport: "police_report",
  selectedAgencyIds: "selected_agencies",
};

/** Onboarding profile keys, mapped onto registry keys. */
export const ONBOARDING_FIELD_MAP: Record<string, IntakeFieldKey> = {
  goal_category: "goal_category",
  goal_summary: "goal_summary",
  target_timeline: "target_timeline",
  documents_ready: "documents_ready",
  problem_types: "problem_types",
  update_preference: "update_preference",
};

export interface CollectedField {
  field: IntakeFieldKey;
  /** The record that holds the value, e.g.
   *  "onboarding-session:<id>:welcome" or "freeze-profile:<consumerId>". */
  sourceRecord: string;
  collectedBy: IntakeEngine;
  collectedAt: string;
  /** Engines that have reused this field since it was collected. */
  reusedBy: IntakeEngine[];
}

const registry = new Map<string, Map<IntakeFieldKey, CollectedField>>();

function consumerFields(consumerId: string): Map<IntakeFieldKey, CollectedField> {
  let fields = registry.get(consumerId);
  if (!fields) {
    fields = new Map();
    registry.set(consumerId, fields);
  }
  return fields;
}

/**
 * Record that a field was collected. Idempotent: re-recording the
 * same field for the same consumer keeps the FIRST source record
 * (the original collection), never overwrites it with a later copy.
 */
export function recordCollectedField(
  consumerId: string,
  field: IntakeFieldKey,
  sourceRecord: string,
  collectedBy: IntakeEngine,
): CollectedField {
  const fields = consumerFields(consumerId);
  const existing = fields.get(field);
  if (existing) return existing;
  const entry: CollectedField = {
    field,
    sourceRecord,
    collectedBy,
    collectedAt: new Date().toISOString(),
    reusedBy: [],
  };
  fields.set(field, entry);
  return entry;
}

/** The collected-field record for one field, or null when not collected. */
export function isFieldCollected(consumerId: string, field: IntakeFieldKey): CollectedField | null {
  return registry.get(consumerId)?.get(field) ?? null;
}

/** Every field collected for one consumer. */
export function getCollectedFields(consumerId: string): CollectedField[] {
  return [...(registry.get(consumerId)?.values() ?? [])];
}

export type FieldReuseResult =
  | { reused: true; sourceRecord: string; field: IntakeFieldKey }
  | { reused: false; reason: string; field: IntakeFieldKey };

/**
 * Ask to reuse an already-collected field instead of re-asking it.
 * Returns `reused: true` with the source record (the caller reads
 * the value from there) only when the field was collected AND the
 * consumer permitted reuse for this engine. Without permission the
 * reuse is refused — the caller must ask the consumer, not silently
 * reuse. A field never collected is not reusable either; the caller
 * asks for it normally.
 */
export function requestFieldReuse(
  consumerId: string,
  field: IntakeFieldKey,
  requestingEngine: IntakeEngine,
  permitted: boolean,
): FieldReuseResult {
  const collected = isFieldCollected(consumerId, field);
  if (!collected) {
    return { reused: false, reason: `Field ${field} has not been collected yet — ask for it.`, field };
  }
  if (!permitted) {
    return {
      reused: false,
      reason: `Field ${field} was collected (${collected.sourceRecord}), but reuse needs the consumer's permission — ask before reusing it.`,
      field,
    };
  }
  if (!collected.reusedBy.includes(requestingEngine)) collected.reusedBy.push(requestingEngine);
  return { reused: true, sourceRecord: collected.sourceRecord, field };
}

/** For tests: clear the local-only registry between cases. */
export function __clearIntakeRegistryForTests(): void {
  registry.clear();
}

/**
 * Erasure (Forced Phase 1 (a)): forget every collected-field
 * entry for one consumer. The registry holds presence + source
 * record only, never a value — but the presence records are
 * still the consumer's data, so they go with the rest. Returns
 * the number of field entries forgotten.
 */
export function deleteCollectedFieldsForConsumer(consumerId: string): number {
  const entries = registry.get(consumerId);
  if (!entries) return 0;
  const n = entries.size;
  registry.delete(consumerId);
  return n;
}
